/**
 * Held orders and POS drafts (features 1.15 + 1.24 hold/recall).
 *
 * A hold parks a cart on the server so any terminal in the outlet can recall
 * it: a table move, a hand-over between cashiers, or a browser that is about
 * to be closed. The legacy POS kept its drafts in `localStorage`, which meant
 * they disappeared with the browser profile. `kind = 'draft'` rows back the
 * POS draft drawer and are replaced atomically by `syncDraftsDB`; `kind =
 * 'hold'` rows are individual parked orders.
 *
 * The module owns the payload shape (a JSON cart) but not the cart's pricing:
 * the POS totals the cart before it calls `createPosCheckoutDB`.
 */

const { AppError } = require("../utils/errors");

let _pool = null;
function pool() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

let _audit = null;
function audit() {
  if (!_audit) _audit = require("./audit.service");
  return _audit;
}

let _events = null;
function events() {
  if (!_events) _events = require("./events.service");
  return _events;
}

/* ========================================================================== */
/* Pure helpers                                                               */
/* ========================================================================== */

const MAX_DRAFTS = 200;

/** MySQL may hand a JSON column back as a string â€” always return an object. */
function parseJson(value, fallback = null) {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch (e) {
    return fallback;
  }
}

/** A cart line's extended value in minor units. */
function lineTotalMinor(line) {
  const quantity = line ? Math.max(0, Number(line.quantity) || 0) : 0;
  if (line && Number.isFinite(Number(line.price_minor))) {
    return Math.round(Number(line.price_minor)) * quantity;
  }
  /* Legacy POS carts carry a major-unit `price`. */
  if (!line) return 0;
  const major = Number(line.price);
  if (!Number.isFinite(major)) return 0;
  return Math.round(major * 100) * quantity;
}

/**
 * Summarise a cart without re-pricing it.
 * @param {Array} cart
 * @returns {{ lines:number, quantity:number, subtotal_minor:number }}
 */
function summariseCart(cart) {
  const lines = Array.isArray(cart) ? cart : [];
  let quantity = 0;
  let subtotal = 0;
  for (const line of lines) {
    quantity += Math.max(0, Number(line && line.quantity) || 0);
    subtotal += lineTotalMinor(line);
  }
  return { lines: lines.length, quantity, subtotal_minor: subtotal };
}

/**
 * Validate and normalise a POS draft.
 * @param {object} draft
 * @param {number} index
 */
function normaliseDraft(draft, index = 0) {
  if (!draft || typeof draft !== "object") {
    throw AppError.badRequest("VALIDATION_ERROR", `Draft ${index + 1} is not an object`);
  }
  const cart = Array.isArray(draft.cart) ? draft.cart : draft.items;
  if (!Array.isArray(cart)) {
    throw AppError.badRequest("VALIDATION_ERROR", `Draft ${index + 1} has no cart`);
  }
  const clientRef = String(draft.client_ref || draft.clientRef || draft.id || `draft-${index + 1}`).trim();
  if (!clientRef || clientRef.length > 64) {
    throw AppError.badRequest("VALIDATION_ERROR", `Draft ${index + 1} has an invalid client_ref`);
  }
  return {
    client_ref: clientRef,
    title: String(draft.title || draft.nameRef || draft.name || "").slice(0, 150) || null,
    meta: {
      date: draft.date || null,
      customer_type: draft.customerType || null,
      table_id: draft.tableId || null,
    },
    payload: { cart },
  };
}

/**
 * Validate a whole draft set.
 * @param {Array} drafts
 * @returns {Array}
 */
function normaliseDrafts(drafts) {
  if (!Array.isArray(drafts)) {
    throw AppError.badRequest("VALIDATION_ERROR", "drafts must be an array");
  }
  if (drafts.length > MAX_DRAFTS) {
    throw AppError.badRequest(
      "VALIDATION_ERROR",
      `A terminal may hold at most ${MAX_DRAFTS} drafts`
    );
  }
  const seen = new Set();
  return drafts.map((draft, index) => {
    const normalised = normaliseDraft(draft, index);
    if (seen.has(normalised.client_ref)) {
      throw AppError.badRequest(
        "VALIDATION_ERROR",
        `Duplicate draft client_ref: ${normalised.client_ref}`
      );
    }
    seen.add(normalised.client_ref);
    return normalised;
  });
}

/** Is a hold past its expiry? */
function isHoldExpired(expiresAt, now = new Date()) {
  if (!expiresAt) return false;
  const at = expiresAt instanceof Date ? expiresAt : new Date(expiresAt);
  if (Number.isNaN(at.getTime())) return false;
  return at.getTime() <= now.getTime();
}

/** The shape the API returns for a held order. */
function toHeldOrder(row) {
  return {
    id: row.id,
    client_ref: row.client_ref || null,
    kind: row.kind || "hold",
    title: row.title || null,
    table_id: row.table_id ?? null,
    customer_id: row.customer_id ?? null,
    status: row.status,
    payload: parseJson(row.payload, { cart: [] }),
    meta: parseJson(row.meta, {}),
    expires_at: row.expires_at || null,
    created_by: row.created_by || null,
    created_at: row.created_at,
    restored_at: row.restored_at || null,
    totals: summariseCart(parseJson(row.payload, { cart: [] }).cart),
  };
}

/* ========================================================================== */
/* DB                                                                         */
/* ========================================================================== */

/**
 * Park a cart.
 * @param {number} tenantId
 * @param {object} payload { title, table_id, customer_id, cart, expires_in_minutes, client_ref }
 * @param {string} username
 */
exports.holdOrderDB = async (tenantId, payload = {}, username = null) => {
  const { queryOne } = pool();
  const draft = normaliseDraft(
    {
      client_ref: payload.client_ref,
      title: payload.title,
      cart: payload.cart,
      date: payload.date,
    },
    0
  );
  if (!draft.payload.cart.length) {
    throw AppError.badRequest("VALIDATION_ERROR", "A hold needs at least one cart line");
  }
  const minutes = Math.max(1, Math.min(24 * 60, Number(payload.expires_in_minutes) || 24 * 60));
  const expiresAt = new Date(Date.now() + minutes * 60 * 1000);

  await queryOne(
    `INSERT INTO held_orders
       (tenant_id, outlet_id, table_id, customer_id, title, payload, meta, status, kind,
        expires_at, created_by, client_ref)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'held', 'hold', ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       title = VALUES(title), payload = VALUES(payload), meta = VALUES(meta),
       status = 'held', restored_at = NULL, expires_at = VALUES(expires_at)`,
    [
      tenantId,
      payload.outlet_id ?? null,
      payload.table_id ?? null,
      payload.customer_id ?? null,
      draft.title,
      JSON.stringify(draft.payload),
      JSON.stringify(draft.meta),
      expiresAt,
      username,
      draft.client_ref,
    ]
  );

  const inserted = await queryOne(
    `SELECT * FROM held_orders WHERE tenant_id = ? AND client_ref = ? LIMIT 1`,
    [tenantId, draft.client_ref]
  );
  if (!inserted) throw AppError.internal("HELD_ORDER_NOT_STORED", "The order could not be held");

  await auditSafe(tenantId, username, "hold", inserted, draft);
  events().emit("order.held", { tenant_id: tenantId, held_order_id: inserted.id, table_id: payload.table_id });
  return toHeldOrder(inserted);
};

/** List active holds (not drafts). */
exports.listHeldOrdersDB = async (tenantId, filters = {}) => {
  const { query } = pool();
  const where = ["tenant_id = ?", "status = 'held'", "kind = 'hold'", "(expires_at IS NULL OR expires_at > NOW())"];
  const params = [tenantId];
  if (filters.outlet_id) {
    where.push("outlet_id = ?");
    params.push(Number(filters.outlet_id));
  }
  if (filters.table_id) {
    where.push("table_id = ?");
    params.push(Number(filters.table_id));
  }
  const rows = await query(
    `SELECT * FROM held_orders WHERE ${where.join(" AND ")} ORDER BY created_at DESC LIMIT 200`,
    params
  );
  return rows.map(toHeldOrder);
};

/** Fetch one hold. */
exports.getHeldOrderDB = async (tenantId, id) => {
  const { queryOne } = pool();
  const row = await queryOne(`SELECT * FROM held_orders WHERE id = ? AND tenant_id = ? LIMIT 1`, [
    Number(id),
    tenantId,
  ]);
  if (!row) throw AppError.notFound("HELD_ORDER_NOT_FOUND", "Held order not found");
  return toHeldOrder(row);
};

/**
 * Recall (restore) a hold. The caller receives the parked cart and is expected
 * to resume checkout; the row is kept for audit with `status = 'restored'`.
 */
exports.recallHeldOrderDB = async (tenantId, id, username = null) => {
  const { withTransaction } = pool();
  const restored = await withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT * FROM held_orders WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [Number(id), tenantId]
    );
    const row = rows[0];
    if (!row) throw AppError.notFound("HELD_ORDER_NOT_FOUND", "Held order not found");
    if (row.status !== "held") {
      throw AppError.conflict("HELD_ORDER_NOT_HELD", `This order is already ${row.status}`);
    }
    if (isHoldExpired(row.expires_at)) {
      await conn.query(`UPDATE held_orders SET status = 'expired' WHERE id = ? AND tenant_id = ?`, [
        row.id,
        tenantId,
      ]);
      throw AppError.conflict("HELD_ORDER_EXPIRED", "This hold has expired");
    }
    await conn.query(
      `UPDATE held_orders SET status = 'restored', restored_at = NOW() WHERE id = ? AND tenant_id = ?`,
      [row.id, tenantId]
    );
    return { ...row, status: "restored", restored_at: new Date() };
  });

  await auditSafe(tenantId, username, "recall", restored, null);
  events().emit("order.recalled", { tenant_id: tenantId, held_order_id: restored.id });
  return toHeldOrder(restored);
};

/** Discard a hold without restoring it. */
exports.discardHeldOrderDB = async (tenantId, id, username = null) => {
  const { queryOne } = pool();
  const row = await queryOne(
    `SELECT * FROM held_orders WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [Number(id), tenantId]
  );
  if (!row) throw AppError.notFound("HELD_ORDER_NOT_FOUND", "Held order not found");
  if (row.status !== "held") {
    throw AppError.conflict("HELD_ORDER_NOT_HELD", `This order is already ${row.status}`);
  }
  await pool().query(
    `UPDATE held_orders SET status = 'expired' WHERE id = ? AND tenant_id = ?`,
    [row.id, tenantId]
  );
  await auditSafe(tenantId, username, "discard", row, null);
  return { id: Number(id), status: "expired" };
};

/**
 * Replace a terminal's draft set atomically.
 *
 * Drafts missing from the submitted set are expired, submitted drafts are
 * upserted by `client_ref`. That keeps the browser cache and the server in
 * step without every keystroke becoming a REST call.
 */
exports.syncDraftsDB = async (tenantId, drafts, username = null) => {
  const { withTransaction } = pool();
  const normalised = normaliseDrafts(drafts);

  const saved = await withTransaction(async (conn) => {
    for (const draft of normalised) {
      await conn.query(
        `INSERT INTO held_orders
           (tenant_id, title, payload, meta, status, kind, created_by, client_ref)
         VALUES (?, ?, ?, ?, 'held', 'draft', ?, ?)
         ON DUPLICATE KEY UPDATE
           title = VALUES(title), payload = VALUES(payload), meta = VALUES(meta),
           status = 'held', restored_at = NULL`,
        [tenantId, draft.title, JSON.stringify(draft.payload), JSON.stringify(draft.meta), username, draft.client_ref]
      );
    }

    const refs = normalised.map((draft) => draft.client_ref);
    if (refs.length) {
      await conn.query(
        `UPDATE held_orders SET status = 'expired'
          WHERE tenant_id = ? AND kind = 'draft' AND status = 'held'
            AND client_ref IS NOT NULL AND client_ref NOT IN (${refs.map(() => "?").join(",")})`,
        [tenantId, ...refs]
      );
    } else {
      await conn.query(
        `UPDATE held_orders SET status = 'expired'
          WHERE tenant_id = ? AND kind = 'draft' AND status = 'held' AND client_ref IS NOT NULL`,
        [tenantId]
      );
    }

    const [rows] = await conn.query(
      `SELECT * FROM held_orders
        WHERE tenant_id = ? AND kind = 'draft' AND status = 'held'
        ORDER BY created_at DESC LIMIT 200`,
      [tenantId]
    );
    return rows;
  });

  if (normalised.length) {
    await auditSafe(
      tenantId,
      username,
      "draft_sync",
      { id: normalised.length },
      { count: normalised.length }
    );
  }
  return saved.map(toHeldOrder);
};

/** List a terminal's drafts. */
exports.listDraftsDB = async (tenantId) => {
  const { query } = pool();
  const rows = await query(
    `SELECT * FROM held_orders
      WHERE tenant_id = ? AND kind = 'draft' AND status = 'held'
      ORDER BY created_at DESC LIMIT 200`,
    [tenantId]
  );
  return rows.map(toHeldOrder);
};

/** Expire stale holds and drafts (the scheduler calls this hourly). */
exports.expireHeldOrdersDB = async (tenantId = null) => {
  const { query } = pool();
  if (tenantId) {
    return query(
      `UPDATE held_orders SET status = 'expired'
        WHERE expires_at IS NOT NULL AND expires_at <= NOW() AND status = 'held' AND tenant_id = ?`,
      [tenantId]
    );
  }
  return query(
    `UPDATE held_orders SET status = 'expired'
      WHERE expires_at IS NOT NULL AND expires_at <= NOW() AND status = 'held'`
  );
};

/* -------------------------------------------------------------------------- */

async function auditSafe(tenantId, username, verb, row, draft) {
  try {
    await audit().record(
      {
        action: audit().ACTIONS.UPDATE,
        entity: "held_order",
        entity_id: row && row.id,
        summary: `Held order ${verb}`,
        after: draft ? { client_ref: draft.client_ref, lines: draft.payload.cart.length } : null,
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must never break the operation */
  }
}

exports.parseJson = parseJson;
exports.lineTotalMinor = lineTotalMinor;
exports.summariseCart = summariseCart;
exports.normaliseDraft = normaliseDraft;
exports.normaliseDrafts = normaliseDrafts;
exports.isHoldExpired = isHoldExpired;
exports.toHeldOrder = toHeldOrder;
exports.MAX_DRAFTS = MAX_DRAFTS;
