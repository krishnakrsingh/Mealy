/**
 * Onboarding setup wizard.
 *
 * A guided, resumable, multi step setup of a brand new tenant:
 *
 *   business_profile -> currency_gstin -> outlets -> menu_categories ->
 *   menu_items -> tables -> payment_methods -> taxes -> staff -> review
 *
 * The progress lives in `tenant_setup_wizard`, so a tenant can leave the wizard
 * and come back to it. The validation of every step is PURE (see
 * `validateStep`), the persistence is separate.
 */

const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { query, queryOne, withTransaction } = require("../db/pool");
const { AppError } = require("../utils/errors");
const { CONFIG } = require("../config");
const audit = require("./audit.service");
const events = require("./events.service");

/**
 * The steps of the wizard, in order.
 *
 * `fields` describes what the step collects. `validate` is a pure function
 * that returns an array of error messages (empty when the step is valid).
 */
const STEPS = [
  {
    key: "business_profile",
    label: "Business profile",
    fields: ["businessName", "address", "phone", "email"],
    validate: (data = {}) => {
      const errors = [];
      if (!data.businessName || String(data.businessName).trim().length < 2) {
        errors.push("businessName is required");
      }
      if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(data.email))) {
        errors.push("email must be a valid address");
      }
      if (data.phone && String(data.phone).trim().length < 6) {
        errors.push("phone must be at least 6 characters");
      }
      return errors;
    },
  },
  {
    key: "currency_gstin",
    label: "Currency and GSTIN",
    fields: ["currency", "gstin", "isGstRegistered"],
    validate: (data = {}) => {
      const errors = [];
      if (!data.currency || !/^[A-Z]{3}$/.test(String(data.currency).toUpperCase())) {
        errors.push("currency must be a 3 letter ISO code");
      }
      if (data.isGstRegistered && data.gstin && !/^[0-9A-Z]{15}$/.test(String(data.gstin).toUpperCase())) {
        errors.push("gstin must be 15 characters");
      }
      return errors;
    },
  },
  {
    key: "outlets",
    label: "Outlets",
    fields: ["outlets"],
    validate: (data = {}) => {
      const errors = [];
      if (!Array.isArray(data.outlets) || data.outlets.length === 0) {
        errors.push("at least one outlet is required");
        return errors;
      }
      data.outlets.forEach((outlet, index) => {
        if (!outlet || !outlet.name) errors.push(`outlets[${index}].name is required`);
      });
      return errors;
    },
  },
  {
    key: "menu_categories",
    label: "Menu categories",
    fields: ["categories"],
    validate: (data = {}) => {
      const errors = [];
      if (!Array.isArray(data.categories) || data.categories.length === 0) {
        errors.push("at least one category is required");
        return errors;
      }
      data.categories.forEach((category, index) => {
        if (!category || !category.title) errors.push(`categories[${index}].title is required`);
      });
      return errors;
    },
  },
  {
    key: "menu_items",
    label: "Menu items",
    fields: ["menuItems"],
    validate: (data = {}) => {
      const errors = [];
      if (!Array.isArray(data.menuItems) || data.menuItems.length === 0) {
        errors.push("at least one menu item is required");
        return errors;
      }
      data.menuItems.forEach((item, index) => {
        if (!item || !item.title) errors.push(`menuItems[${index}].title is required`);
        const price = Number(item?.price);
        if (!Number.isFinite(price) || price < 0) errors.push(`menuItems[${index}].price must be a positive number`);
        if (item && item.category && !String(item.category).trim()) {
          errors.push(`menuItems[${index}].category is required`);
        }
      });
      return errors;
    },
  },
  {
    key: "tables",
    label: "Tables",
    fields: ["tables"],
    validate: (data = {}) => {
      const errors = [];
      if (!Array.isArray(data.tables) || data.tables.length === 0) {
        errors.push("at least one table is required");
        return errors;
      }
      data.tables.forEach((table, index) => {
        if (!table || !table.title) errors.push(`tables[${index}].title is required`);
        const capacity = Number(table?.capacity);
        if (!Number.isFinite(capacity) || capacity < 0) {
          errors.push(`tables[${index}].capacity must be a number`);
        }
      });
      return errors;
    },
  },
  {
    key: "payment_methods",
    label: "Payment methods",
    fields: ["paymentMethods"],
    validate: (data = {}) => {
      const errors = [];
      if (!Array.isArray(data.paymentMethods) || data.paymentMethods.length === 0) {
        errors.push("at least one payment method is required");
        return errors;
      }
      data.paymentMethods.forEach((method, index) => {
        if (!method || !method.title) errors.push(`paymentMethods[${index}].title is required`);
      });
      return errors;
    },
  },
  {
    key: "taxes",
    label: "Taxes",
    fields: ["taxes"],
    validate: (data = {}) => {
      const errors = [];
      if (!Array.isArray(data.taxes)) {
        errors.push("taxes must be an array");
        return errors;
      }
      data.taxes.forEach((tax, index) => {
        if (!tax || !tax.title) errors.push(`taxes[${index}].title is required`);
        const rate = Number(tax?.rate);
        if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
          errors.push(`taxes[${index}].rate must be between 0 and 100`);
        }
      });
      return errors;
    },
  },
  {
    key: "staff",
    label: "Staff",
    fields: ["staff"],
    validate: (data = {}) => {
      const errors = [];
      if (!Array.isArray(data.staff)) return errors;
      const emails = new Set();
      data.staff.forEach((member, index) => {
        if (!member || !member.email) {
          errors.push(`staff[${index}].email is required`);
          return;
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(member.email))) {
          errors.push(`staff[${index}].email must be a valid address`);
        }
        const key = String(member.email).toLowerCase();
        if (emails.has(key)) errors.push(`staff[${index}].email is duplicated`);
        emails.add(key);
      });
      return errors;
    },
  },
  {
    key: "review",
    label: "Review",
    fields: [],
    validate: (data = {}) => {
      const errors = [];
      const required = ["business_profile", "currency_gstin", "outlets", "menu_categories", "menu_items", "tables", "payment_methods", "taxes", "staff"];
      for (const key of required) {
        const step = STEPS.find((candidate) => candidate.key === key);
        if (!step) continue;
        const stepErrors = step.validate(data[key] || {});
        if (stepErrors.length) errors.push(`${key}: ${stepErrors.join(", ")}`);
      }
      return errors;
    },
  },
];

/** The step keys, in order. */
const STEP_KEYS = STEPS.map((step) => step.key);

/**
 * The step that follows a given step.
 * @param {string} stepKey
 * @returns {string|null}
 */
function nextStep(stepKey) {
  const index = STEP_KEYS.indexOf(stepKey);
  if (index === -1 || index === STEP_KEYS.length - 1) return null;
  return STEP_KEYS[index + 1];
}

/**
 * Validate one step of the wizard.
 *
 * @param {string} stepKey
 * @param {object} data the payload of that step
 * @returns {{valid:boolean, errors:string[]}}
 */
function validateStep(stepKey, data) {
  const step = STEPS.find((candidate) => candidate.key === stepKey);
  if (!step) {
    return { valid: false, errors: [`unknown step "${stepKey}"`] };
  }
  const errors = step.validate(data || {});
  return { valid: errors.length === 0, errors };
}

/**
 * The wizard state of a tenant.
 * @param {number} tenantId
 */
async function getState(tenantId) {
  const row = await queryOne(
    `SELECT id, tenant_id, current_step, status, completed_steps, data, completed_at, created_at, updated_at
       FROM tenant_setup_wizard WHERE tenant_id = ? LIMIT 1`,
    [tenantId]
  );

  const parse = (value, fallback) => {
    if (value === null || value === undefined) return fallback;
    if (typeof value === "object") return value;
    try {
      return JSON.parse(value);
    } catch (error) {
      return fallback;
    }
  };

  return {
    tenantId: Number(tenantId),
    exists: Boolean(row),
    currentStep: row ? row.current_step : STEP_KEYS[0],
    status: row ? row.status : "not_started",
    completedSteps: row ? parse(row.completed_steps, []) : [],
    data: row ? parse(row.data, {}) : {},
    completedAt: row ? row.completed_at : null,
    steps: STEPS.map((step) => ({ key: step.key, label: step.label, fields: step.fields })),
  };
}

/**
 * Save the result of a step and move the wizard forward.
 *
 * @param {object} params { tenantId, step, data, actor }
 * @returns {Promise<object>} the new wizard state
 */
async function saveStep(params = {}) {
  const { tenantId, step, data = {}, actor = null } = params;
  if (!tenantId) throw AppError.badRequest("MISSING_TENANT", "A tenant is required");

  const validation = validateStep(step, data);
  if (!validation.valid) {
    throw AppError.unprocessable("INVALID_STEP", validation.errors.join("; "), { errors: validation.errors });
  }

  const state = await getState(tenantId);
  const merged = { ...state.data, [step]: data };
  const completedSteps = state.completedSteps.includes(step)
    ? state.completedSteps
        : [...state.completedSteps, step];

  const upcoming = nextStep(step);
  const status = upcoming ? "in_progress" : "completed";

  await query(
    `INSERT INTO tenant_setup_wizard (tenant_id, current_step, status, completed_steps, data, completed_at)
     VALUES (?, ?, ?, ?, ?, ${status === "completed" ? "NOW()" : "NULL"})
     ON DUPLICATE KEY UPDATE current_step = VALUES(current_step),
                             status = VALUES(status),
                             completed_steps = VALUES(completed_steps),
                             data = VALUES(data),
                             completed_at = ${status === "completed" ? "NOW()" : "completed_at"}`,
    [tenantId, upcoming || step, status, JSON.stringify(completedSteps), JSON.stringify(merged)]
  );

  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "setup_wizard",
      entity_id: tenantId,
      summary: `Setup wizard step "${step}" completed`,
    },
    { tenant_id: tenantId, username: actor }
  );

  return getState(tenantId);
}

/**
 * Jump to a step (the wizard can be resumed at any point).
 * @param {object} params { tenantId, step }
 */
async function goToStep(params = {}) {
  const { tenantId, step } = params;
  if (!STEP_KEYS.includes(step)) {
    throw AppError.badRequest("UNKNOWN_STEP", "Unknown wizard step");
  }
  await query(
    `INSERT INTO tenant_setup_wizard (tenant_id, current_step, status)
     VALUES (?, ?, 'in_progress')
     ON DUPLICATE KEY UPDATE current_step = VALUES(current_step), status = 'in_progress'`,
    [tenantId, step]
  );
  return getState(tenantId);
}

/**
 * Reset the wizard of a tenant.
 * @param {object} params { tenantId, actor }
 */
async function reset(params = {}) {
  const { tenantId, actor = null } = params;
  await query("DELETE FROM tenant_setup_wizard WHERE tenant_id = ?", [tenantId]);
  await audit.record(
    {
      action: audit.ACTIONS.DELETE,
      entity: "setup_wizard",
      entity_id: tenantId,
      summary: "Setup wizard reset",
    },
    { tenant_id: tenantId, username: actor }
  );
  return getState(tenantId);
}

/**
 * Apply the wizard data to the real tables.
 *
 * Everything happens in ONE transaction: either the tenant is fully set up,
 * or nothing is written.
 *
 * @param {object} params { tenantId, actor }
 * @returns {Promise<object>} a summary of what was created
 */
async function complete(params = {}) {
  const { tenantId, actor = null } = params;
  if (!tenantId) throw AppError.badRequest("MISSING_TENANT", "A tenant is required");

  const state = await getState(tenantId);
  const review = validateStep("review", state.data);
  if (!review.valid) {
    throw AppError.unprocessable("WIZARD_INCOMPLETE", review.errors.join("; "), {
      errors: review.errors,
    });
  }

  const data = state.data;
  const summary = {
    outlets: 0,
    categories: 0,
    menuItems: 0,
    tables: 0,
    paymentMethods: 0,
    taxes: 0,
    staff: 0,
    staffInvites: [],
  };

  await withTransaction(async (conn) => {
    /* --- business profile --------------------------------------------- */
    const profile = data.business_profile || {};
    await conn.query(
      `INSERT INTO store_details (tenant_id, store_name, address, phone, email, currency)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE store_name = VALUES(store_name), address = VALUES(address),
                               phone = VALUES(phone), email = VALUES(email), currency = VALUES(currency)`,
      [
        tenantId,
        profile.businessName || null,
        profile.address || null,
        profile.phone || null,
        profile.email || null,
        (data.currency_gstin || {}).currency || null,
      ]
    );
    await conn.query("UPDATE tenants SET name = ? WHERE id = ?", [
      profile.businessName || null,
      tenantId,
    ]);

    /* --- currency and GSTIN ------------------------------------------ */
    const compliance = data.currency_gstin || {};
    await conn.query(
      `UPDATE tenants SET primary_currency = ?, gstin = ?, is_gst_registered = ? WHERE id = ?`,
      [
        String(compliance.currency || "INR").toUpperCase(),
        compliance.gstin ? String(compliance.gstin).toUpperCase() : null,
        compliance.isGstRegistered === false ? 0 : 1,
        tenantId,
      ]
    );

    /* --- outlets ------------------------------------------------------- */
    const outlets = Array.isArray(data.outlets?.outlets) ? data.outlets.outlets : [];
    for (let index = 0; index < outlets.length; index += 1) {
      const outlet = outlets[index] || {};
      await conn.query(
        `INSERT INTO outlets (tenant_id, name, code, address, phone, email, currency, timezone, is_default, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [
          tenantId,
          outlet.name,
          outlet.code || `OUT${index + 1}`,
          outlet.address || null,
          outlet.phone || null,
          outlet.email || null,
          String(compliance.currency || "INR").toUpperCase(),
          outlet.timezone || "Asia/Kolkata",
          index === 0 ? 1 : 0,
        ]
      );
      summary.outlets += 1;
    }

    /* --- categories ---------------------------------------------------- */
    const categoryIds = new Map();
    const categories = Array.isArray(data.menu_categories?.categories) ? data.menu_categories.categories : [];
    for (const category of categories) {
      const [result] = await conn.query(
        `INSERT INTO categories (title, tenant_id, is_enabled) VALUES (?, ?, 1)`,
        [category.title, tenantId]
      );
      categoryIds.set(String(category.title).toLowerCase(), result.insertId);
      summary.categories += 1;
    }

    /* --- taxes (the menu items may reference them) --------------------- */
    const taxIds = new Map();
    const taxes = Array.isArray(data.taxes?.taxes) ? data.taxes.taxes : [];
    for (const tax of taxes) {
      const [result] = await conn.query(
        `INSERT INTO taxes (title, rate, type, tenant_id) VALUES (?, ?, ?, ?)`,
        [tax.title, Number(tax.rate || 0), tax.type || "exclusive", tenantId]
      );
      taxIds.set(String(tax.title).toLowerCase(), result.insertId);
      summary.taxes += 1;
    }

    /* --- menu items ---------------------------------------------------- */
    const menuItems = Array.isArray(data.menu_items?.menuItems) ? data.menu_items.menuItems : [];
    for (const item of menuItems) {
      const categoryId = categoryIds.get(String(item.category || "").toLowerCase()) || null;
      const taxId = item.tax ? taxIds.get(String(item.tax).toLowerCase()) || null : null;
      const price = Number(item.price || 0);
      await conn.query(
        `INSERT INTO menu_items (title, price, net_price, tax_id, category, tenant_id, is_enabled, description)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
        [
          item.title,
          price,
          price,
          taxId,
          categoryId,
          tenantId,
          item.description || null,
        ]
      );
      summary.menuItems += 1;
    }

    /* --- tables -------------------------------------------------------- */
    const tables = Array.isArray(data.tables?.tables) ? data.tables.tables : [];
    for (const table of tables) {
      await conn.query(
        `INSERT INTO store_tables (table_title, floor, seating_capacity, tenant_id) VALUES (?, ?, ?, ?)`,
        [table.title, table.floor || "Ground Floor", Number(table.capacity || 0), tenantId]
      );
      summary.tables += 1;
    }

    /* --- payment methods ----------------------------------------------- */
    const paymentMethods = Array.isArray(data.payment_methods?.paymentMethods) ? data.payment_methods.paymentMethods : [];
    for (const method of paymentMethods) {
      await conn.query(
        `INSERT INTO payment_types (title, is_active, tenant_id) VALUES (?, 1, ?)`,
        [method.title, tenantId]
      );
      summary.paymentMethods += 1;
    }

    /* --- staff (role is server-set to "user" — never from client payload) --- */
    const staff = Array.isArray(data.staff?.staff) ? data.staff.staff : [];
    for (const member of staff) {
      const existing = await conn.query("SELECT username FROM users WHERE username = ? LIMIT 1", [
        member.email,
      ]);
      if (existing[0] && existing[0].length) {
        continue;
      }
      const temporaryPassword = crypto.randomBytes(12).toString("base64url");
      const passwordHash = await bcrypt.hash(temporaryPassword, CONFIG.PASSWORD_SALT);
      await conn.query(
        `INSERT INTO users (username, password, name, role, tenant_id) VALUES (?, ?, ?, ?, ?)`,
        [member.email, passwordHash, member.name || member.email, "user", tenantId]
      );
      const resetToken = crypto.randomBytes(20).toString("hex");
      try {
        await conn.query(
          `INSERT INTO reset_password_tokens (username, tenant_id, reset_token, expires_at) VALUES (?, ?, ?, ?)`,
          [member.email, tenantId, crypto.createHash("sha256").update(resetToken).digest("hex"),
            new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)]
        );
      } catch (error) {
        if (error && error.code !== "ER_BAD_FIELD_ERROR" && !/tenant_id/i.test(String(error.message || ""))) throw error;
      }
      summary.staff += 1;
      summary.staffInvites.push({ email: member.email, name: member.name || member.email });
    }

    await conn.query(
      `UPDATE tenant_setup_wizard SET status = 'completed', completed_at = NOW() WHERE tenant_id = ?`,
      [tenantId]
    );
  });

  await audit.record(
    {
      action: audit.ACTIONS.CREATE,
      entity: "setup_wizard",
      entity_id: tenantId,
      summary: "Setup wizard completed",
      after: summary,
    },
    { tenant_id: tenantId, username: actor }
  );

  events.emit("tenant.setup_completed", { tenantId, summary });
  return summary;
}

module.exports = {
  STEPS,
  STEP_KEYS,
  nextStep,
  validateStep,
  getState,
  saveStep,
  goToStep,
  reset,
  complete,
};
