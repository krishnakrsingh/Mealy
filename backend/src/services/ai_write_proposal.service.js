/**
 * AI write proposals with human review.
 *
 * The assistant may *propose* a change — create a dish, change a price, add a
 * category, add a modifier, invite a staff member, set a recipe line.
 *
 * NOTHING is applied until a human approves the proposal. A proposal is a row
 * in `write_proposal` with a strict status machine:
 *
 *   pending → approved → applied
 *   pending → rejected
 *   pending → approved → failed
 *
 * The apply step runs inside a transaction and applies exactly ONE proposal.
 * The validation of a proposal is a PURE function, so the allow-list can be
 * tested without a database.
 */

const crypto = require("crypto");

const { AppError } = require("../utils/errors");
const { query, queryOne, withTransaction } = require("../db/pool");
const money = require("../utils/money");
const audit = require("./audit.service");

/* -------------------------------------------------------------------------- */
/* The allow-list                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Validate a payload.
 * @param {object} payload
 * @param {object} rules { required: string[], numbers: string[], strings: string[] }
 * @returns {{ok:boolean, errors:string[], value:object}}
 */
function validatePayload(payload, rules = {}) {
  const errors = [];
  const value = {};
  const source = payload && typeof payload === "object" ? payload : {};

  for (const field of rules.required || []) {
    const raw = source[field];
    if (raw === undefined || raw === null || String(raw).trim() === "") {
      errors.push(`"${field}" is required.`);
    }
  }

  for (const field of rules.strings || []) {
    if (source[field] === undefined || source[field] === null) continue;
    const text = String(source[field]).trim();
    if (!text) {
      errors.push(`"${field}" cannot be empty.`);
      continue;
    }
    if (text.length > (rules.maxLength || 255)) {
      errors.push(`"${field}" is too long.`);
      continue;
    }
    value[field] = text;
  }

  for (const field of rules.numbers || []) {
    if (source[field] === undefined || source[field] === null || source[field] === "") continue;
    const parsed = Number(source[field]);
    if (!Number.isFinite(parsed)) {
      errors.push(`"${field}" must be a number.`);
      continue;
    }
    if (parsed < 0) {
      errors.push(`"${field}" cannot be negative.`);
      continue;
    }
    value[field] = parsed;
  }

  return { ok: errors.length === 0, errors, value };
}

/**
 * The write operations the assistant may propose.
 *
 * Every entry is `{ name, description, scope, validate, apply }`. `apply`
 * receives the transaction connection and MUST use it (never the pool).
 */
const OPERATIONS = {
  "menu_item.create": {
    name: "menu_item.create",
    description: "Create a new dish on the menu.",
    scope: "menu",
    validate(payload = {}) {
      const base = validatePayload(payload, {
        required: ["title"],
        strings: ["title", "description", "category_title"],
        numbers: ["price_minor", "category_id"],
      });
      if (!base.ok) return base;

      const errors = [];
      const value = { ...base.value };

      const priceMinor =
        value.price_minor !== undefined
          ? Number(value.price_minor)
          : money.toMinor(payload.price === undefined ? 0 : payload.price);
      if (!Number.isFinite(priceMinor) || priceMinor < 0) {
        errors.push('"price_minor" must be a non-negative amount in minor units.');
      }
      value.price_minor = Math.round(priceMinor);

      return { ok: errors.length === 0, errors, value };
    },
    async apply(conn, { tenantId, payload, username }) {
      const title = payload.title;
      const price = money.toMajor(payload.price_minor);

      let categoryId = payload.category_id ? Number(payload.category_id) : null;
      if (!categoryId && payload.category_title) {
        const [found] = await conn.query(
          "SELECT id FROM categories WHERE tenant_id = ? AND title = ? LIMIT 1",
          [tenantId, payload.category_title]
        );
        if (found && found.length) {
          categoryId = found[0].id;
        } else {
          const [created] = await conn.query(
            "INSERT INTO categories (title, tenant_id, is_enabled) VALUES (?, ?, 1)",
            [payload.category_title, tenantId]
          );
          categoryId = created?.insertId || null;
        }
      }

      const [result] = await conn.query(
        `INSERT INTO menu_items (title, price, net_price, category, description, tenant_id, is_enabled)
         VALUES (?, ?, ?, ?, ?, ?, 1)`,
        [title, price, price, categoryId, payload.description || null, tenantId]
      );

      return { id: result?.insertId || null, title, price };
    },
  },

  "menu_item.update_price": {
    name: "menu_item.update_price",
    description: "Change the price of an existing dish.",
    scope: "menu",
    validate(payload = {}) {
      const base = validatePayload(payload, {
        required: ["item_id"],
        numbers: ["item_id", "price_minor"],
      });
      if (!base.ok) return base;
      if (base.value.price_minor === undefined) {
        return { ok: false, errors: ['"price_minor" is required.'], value: {} };
      }
      return { ok: true, errors: [], value: { ...base.value, price_minor: Math.round(base.value.price_minor) } };
    },
    async apply(conn, { tenantId, payload }) {
      const price = money.toMajor(payload.price_minor);
      const [result] = await conn.query(
        `UPDATE menu_items SET price = ?, net_price = ?
          WHERE tenant_id = ? AND id = ?`,
        [price, price, tenantId, payload.item_id]
      );
      return { id: payload.item_id, price, updated: Number(result?.affectedRows || 0) };
    },
  },

  "menu_item.deactivate": {
    name: "menu_item.deactivate",
    description: "Take a dish off the menu without deleting its history.",
    scope: "menu",
    validate(payload = {}) {
      const base = validatePayload(payload, { required: ["item_id"], numbers: ["item_id"] });
      if (!base.ok) return base;
      return { ok: true, errors: [], value: base.value };
    },
    async apply(conn, { tenantId, payload }) {
      const [result] = await conn.query(
        "UPDATE menu_items SET is_enabled = 0 WHERE tenant_id = ? AND id = ?",
        [tenantId, payload.item_id]
      );
      return { id: payload.item_id, is_enabled: 0, updated: Number(result?.affectedRows || 0) };
    },
  },

  "category.create": {
    name: "category.create",
    description: "Add a new menu category.",
    scope: "menu",
    validate(payload = {}) {
      const base = validatePayload(payload, { required: ["title"], strings: ["title"] });
      if (!base.ok) return base;
      return { ok: true, errors: [], value: base.value };
    },
    async apply(conn, { tenantId, payload }) {
      const [result] = await conn.query(
        "INSERT INTO categories (title, tenant_id, is_enabled) VALUES (?, ?, 1)",
        [payload.title, tenantId]
      );
      return { id: result?.insertId || null, title: payload.title };
    },
  },

  "menu_item_addon.create": {
    name: "menu_item_addon.create",
    description: "Add a modifier (an extra with its own price) to a dish.",
    scope: "menu",
    validate(payload = {}) {
      const base = validatePayload(payload, {
        required: ["item_id", "title"],
        strings: ["title"],
        numbers: ["item_id", "price_minor"],
      });
      if (!base.ok) return base;
      const errors = [];
      const value = { ...base.value };
      if (value.price_minor === undefined) {
        errors.push('"price_minor" is required.');
      } else {
        value.price_minor = Math.round(value.price_minor);
      }
      return { ok: errors.length === 0, errors, value };
    },
    async apply(conn, { tenantId, payload }) {
      const price = money.toMajor(payload.price_minor || 0);
      const [result] = await conn.query(
        "INSERT INTO menu_item_addons (item_id, title, price, tenant_id) VALUES (?, ?, ?, ?)",
        [payload.item_id, payload.title, price, tenantId]
      );
      return { id: result?.insertId || null, item_id: payload.item_id, title: payload.title, price };
    },
  },

  "menu_item_recipe.set": {
    name: "menu_item_recipe.set",
    description: "Set the quantity of an ingredient in the recipe of a dish.",
    scope: "inventory",
    validate(payload = {}) {
      const base = validatePayload(payload, {
        required: ["menu_item_id", "inventory_item_id", "quantity"],
        numbers: ["menu_item_id", "inventory_item_id", "quantity"],
      });
      if (!base.ok) return base;
      const errors = [];
      const value = { ...base.value };
      if (!(value.quantity > 0)) {
        errors.push('"quantity" must be greater than zero.');
      }
      return { ok: errors.length === 0, errors, value };
    },
    async apply(conn, { tenantId, payload }) {
      const [result] = await conn.query(
        `INSERT INTO menu_item_recipes (menu_item_id, variant_id, addon_id, inventory_item_id, quantity, tenant_id)
         VALUES (?, 0, 0, ?, ?, ?)
         ON DUPLICATE KEY UPDATE quantity = VALUES(quantity)`,
        [payload.menu_item_id, payload.inventory_item_id, payload.quantity, tenantId]
      );
      return {
        id: result?.insertId || null,
        menu_item_id: payload.menu_item_id,
        inventory_item_id: payload.inventory_item_id,
        quantity: payload.quantity,
      };
    },
  },

  "staff_invite.create": {
    name: "staff_invite.create",
    description: "Invite a new staff member with a set of scopes.",
    scope: "staff",
    validate(payload = {}) {
      const base = validatePayload(payload, {
        required: ["email", "role"],
        strings: ["email", "name", "role"],
      });
      if (!base.ok) return base;
      const errors = [];
      const value = { ...base.value };
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value.email || "")) {
        errors.push('"email" must be a valid e-mail address.');
      }
      if (!["admin", "user"].includes(value.role)) {
        errors.push('"role" must be "admin" or "user".');
      }
      if (payload.scopes !== undefined && payload.scopes !== null) {
        if (!Array.isArray(payload.scopes)) {
          errors.push('"scopes" must be an array of scope names.');
        } else {
          value.scopes = payload.scopes.map((scope) => String(scope).trim()).filter(Boolean);
        }
      }
      return { ok: errors.length === 0, errors, value };
    },
    async apply(conn, { tenantId, payload, username }) {
      const token = crypto.randomBytes(24).toString("hex");
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      const [result] = await conn.query(
        `INSERT INTO staff_invites (tenant_id, token, email, name, role, scopes, status, expires_at, invited_by)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
        [
          tenantId,
          token,
          payload.email,
          payload.name || null,
          payload.role,
          payload.scopes ? JSON.stringify(payload.scopes) : null,
          expiresAt,
          username || null,
        ]
      );
      return { id: result?.insertId || null, email: payload.email, role: payload.role };
    },
  },
};

/**
 * The names of the allowed operations.
 */
const OPERATION_NAMES = Object.keys(OPERATIONS);

/**
 * Validate a proposal payload against the allow-list.
 *
 * @param {string} operation
 * @param {object} payload
 * @returns {{ok:boolean, errors:string[], value:object}}
 */
function validateProposal(operation, payload) {
  const definition = OPERATIONS[operation];
  if (!definition) {
    return {
      ok: false,
      errors: [`"${operation}" is not an allowed write operation.`],
      value: {},
    };
  }
  return definition.validate(payload || {});
}

/* -------------------------------------------------------------------------- */
/* The service                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * The status machine of a proposal.
 */
const STATUSES = ["pending", "approved", "rejected", "applied", "failed"];

/**
 * Store a proposal. Nothing is applied.
 *
 * @param {object} entry { tenantId, username, operation, payload, summary }
 * @returns {Promise<object>}
 */
async function createProposal(entry = {}) {
  const { tenantId, username, operation, payload, summary } = entry;

  const validation = validateProposal(operation, payload);
  if (!validation.ok) {
    throw AppError.badRequest("AI_PROPOSAL_INVALID", validation.errors.join(" "));
  }

  const row = await queryOne(
    `INSERT INTO write_proposal (tenant_id, operation, payload, summary, status, created_by)
     VALUES (?, ?, ?, ?, 'pending', ?)`,
    [
      tenantId,
      operation,
      JSON.stringify(validation.value),
      summary ? String(summary).slice(0, 500) : defaultSummary(operation, validation.value),
      username || null,
    ]
  );

  return {
    id: row?.id || null,
    tenant_id: tenantId,
    operation,
    payload: validation.value,
    summary: summary || defaultSummary(operation, validation.value),
    status: "pending",
    created_by: username || null,
  };
}

/**
 * A human readable summary of a proposal.
 * @param {string} operation
 * @param {object} payload
 * @returns {string}
 */
function defaultSummary(operation, payload = {}) {
  switch (operation) {
    case "menu_item.create":
      return `Create the dish "${payload.title}" at ${money.format(payload.price_minor || 0)}.`;
    case "menu_item.update_price":
      return `Change the price of dish #${payload.item_id} to ${money.format(payload.price_minor || 0)}.`;
    case "menu_item.deactivate":
      return `Take dish #${payload.item_id} off the menu.`;
    case "category.create":
      return `Add the category "${payload.title}".`;
    case "menu_item_addon.create":
      return `Add the modifier "${payload.title}" to dish #${payload.item_id}.`;
    case "menu_item_recipe.set":
      return `Set ${payload.quantity} of inventory item #${payload.inventory_item_id} in the recipe of dish #${payload.menu_item_id}.`;
    case "staff_invite.create":
      return `Invite ${payload.email} as ${payload.role}.`;
    default:
      return operation;
  }
}

/**
 * The proposals of a tenant.
 * @param {number} tenantId
 * @param {object} [filters] { status, limit, offset }
 * @returns {Promise<Array<object>>}
 */
async function listProposals(tenantId, filters = {}) {
  const where = ["tenant_id = ?"];
  const params = [tenantId];

  if (filters.status) {
    where.push("status = ?");
    params.push(String(filters.status));
  }
  if (filters.operation) {
    where.push("operation = ?");
    params.push(String(filters.operation));
  }

  const limit = Math.min(Math.max(Number(filters.limit) || 50, 1), 200);
  const offset = Math.max(Number(filters.offset) || 0, 0);

  const rows = await query(
    `SELECT id, tenant_id, operation, payload, summary, status, created_by, reviewed_by,
            reviewed_at, applied_at, result, error_message, created_at
       FROM write_proposal
      WHERE ${where.join(" AND ")}
      ORDER BY created_at DESC, id DESC
      LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );

  return rows.map((row) => ({ ...row, payload: safeParse(row.payload), result: safeParse(row.result) }));
}

/**
 * Read one proposal.
 * @param {number} tenantId
 * @param {number} id
 * @returns {Promise<object|null>}
 */
async function getProposal(tenantId, id) {
  const row = await queryOne(
    `SELECT id, tenant_id, operation, payload, summary, status, created_by, reviewed_by,
            reviewed_at, applied_at, result, error_message, created_at
       FROM write_proposal
      WHERE tenant_id = ? AND id = ?
      LIMIT 1`,
    [tenantId, id]
  );
  if (!row) return null;
  return { ...row, payload: safeParse(row.payload), result: safeParse(row.result) };
}

/**
 * Reject a proposal.
 *
 * NOTHING in the business data changes — only the status of the proposal
 * itself.
 *
 * @param {number} tenantId
 * @param {number} id
 * @param {string} username
 * @returns {Promise<object>}
 */
async function rejectProposal(tenantId, id, username) {
  const proposal = await getProposal(tenantId, id);
  if (!proposal) throw AppError.notFound("AI_PROPOSAL_NOT_FOUND", "Proposal not found");
  if (proposal.status !== "pending") {
    throw AppError.conflict("AI_PROPOSAL_NOT_PENDING", `The proposal is already ${proposal.status}.`);
  }

  await query(
    `UPDATE write_proposal
        SET status = 'rejected', reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP
      WHERE tenant_id = ? AND id = ? AND status = 'pending'`,
    [username || null, tenantId, id]
  );

  await recordAudit(tenantId, username, proposal, "rejected");

  return { ...proposal, status: "rejected", reviewed_by: username || null };
}

/**
 * Approve and apply a proposal.
 *
 * The whole thing happens in one transaction: the write and the status change
 * either both happen or neither does.
 *
 * @param {number} tenantId
 * @param {number} id
 * @param {string} username
 * @returns {Promise<object>}
 */
async function approveProposal(tenantId, id, username) {
  const proposal = await getProposal(tenantId, id);
  if (!proposal) throw AppError.notFound("AI_PROPOSAL_NOT_FOUND", "Proposal not found");
  if (proposal.status !== "pending") {
    throw AppError.conflict("AI_PROPOSAL_NOT_PENDING", `The proposal is already ${proposal.status}.`);
  }

  const definition = OPERATIONS[proposal.operation];
  if (!definition) {
    throw AppError.badRequest("AI_PROPOSAL_INVALID", `"${proposal.operation}" is not an allowed write operation.`);
  }

  const validation = definition.validate(proposal.payload || {});
  if (!validation.ok) {
    throw AppError.badRequest("AI_PROPOSAL_INVALID", validation.errors.join(" "));
  }

  const applied = await withTransaction(async (conn) => {
    const [locked] = await conn.query(
      "SELECT id, status FROM write_proposal WHERE tenant_id = ? AND id = ? FOR UPDATE",
      [tenantId, id]
    );
    if (!locked || !locked.length || locked[0].status !== "pending") {
      throw AppError.conflict("AI_PROPOSAL_NOT_PENDING", "The proposal is no longer pending.");
    }

    const result = await definition.apply(conn, {
      tenantId,
      payload: validation.value,
      username: username || proposal.created_by || null,
    });

    await conn.query(
      `UPDATE write_proposal
          SET status = 'applied', reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP,
              applied_at = CURRENT_TIMESTAMP, result = ?
        WHERE tenant_id = ? AND id = ?`,
      [username || null, JSON.stringify(result || {}), tenantId, id]
    );

    return result;
  }).catch(async (error) => {
    // The transaction rolled back — record the failure outside of it.
    try {
      await query(
        `UPDATE write_proposal
            SET status = 'failed', reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP, error_message = ?
          WHERE tenant_id = ? AND id = ? AND status = 'pending'`,
        [username || null, String(error.message).slice(0, 500), tenantId, id]
      );
    } catch (updateError) {
      console.error("[ai-write-proposal] could not record the failure:", updateError.message);
    }
    throw error;
  });

  await recordAudit(tenantId, username, proposal, "applied", applied);

  return {
    ...proposal,
    status: "applied",
    reviewed_by: username || null,
    result: applied,
  };
}

/**
 * Write the audit row of a review.
 * @param {number} tenantId
 * @param {string} username
 * @param {object} proposal
 * @param {string} outcome
 * @param {object} [result]
 */
async function recordAudit(tenantId, username, proposal, outcome, result) {
  try {
    await audit.record(
      {
        action: audit.ACTIONS.APPROVAL,
        entity: "write_proposal",
        entity_id: proposal.id,
        summary: `AI proposal ${outcome}: ${proposal.operation}`,
        before: { status: "pending", payload: proposal.payload },
        after: { status: outcome, result: result || null },
      },
      { tenant_id: tenantId, username: username || null, role: "admin" }
    );
  } catch (error) {
    console.error("[ai-write-proposal] audit failed:", error.message);
  }
}

/**
 * Parse a JSON column.
 * @param {*} value
 */
function safeParse(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch (error) {
    return null;
  }
}

module.exports = {
  OPERATIONS,
  OPERATION_NAMES,
  STATUSES,
  // pure helpers
  validatePayload,
  validateProposal,
  defaultSummary,
  // service
  createProposal,
  listProposals,
  getProposal,
  rejectProposal,
  approveProposal,
};
