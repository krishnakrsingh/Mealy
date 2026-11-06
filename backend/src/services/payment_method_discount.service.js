/**
 * Payment method discounts.
 *
 * A discount that is attached to a *payment method* — "5% off when the guest
 * pays with UPI" — is stored in `payment_method_discounts` and evaluated by
 * the discount engine of A3 (`src/services/discount_engine.service.js`).
 *
 * The engine understands the `payment_type` scope: a discount with that scope
 * only touches the lines whose `payment_type_id` matches one of its targets.
 * The rows of this table are therefore translated into engine discounts whose
 * scope is `payment_type` and whose single target is the payment method the
 * discount belongs to. When the guest settles with that method the discount
 * applies, otherwise the engine rejects it.
 *
 * The effective discount ends up on the order (`order_discounts`,
 * `orders.discount_total`) and on the invoice (`invoices.discount_total`).
 */

const { query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");
const money = require("../utils/money");
const { evaluateDiscounts } = require("./discount_engine.service");

/** The discount types a payment method discount can have. */
const DISCOUNT_TYPES = Object.freeze(["percentage", "fixed"]);

/** The tax treatments (mirrors the engine). */
const TAX_TREATMENTS = Object.freeze([
  "tax_before_discount",
  "tax_after_discount",
  "inclusive",
  "exclusive",
]);

/**
 * Translate the rows of `payment_method_discounts` into engine discounts.
 *
 * @param {Array} rows
 * @returns {Array} engine compatible discount definitions
 */
function toEngineDiscounts(rows) {
  return (rows || []).map((row) => ({
    id: Number(row.id),
    name: row.name,
    type: DISCOUNT_TYPES.includes(row.type) ? row.type : "percentage",
    value: Number(row.value) || 0,
    /* The engine works in minor units. */
    value_minor: money.toMinor(Number(row.value) || 0),
    scope: "payment_type",
    application: "automatic",
    stacking_mode: row.stacking_mode || "allow",
    priority: Number(row.priority ?? 100),
    tax_treatment: TAX_TREATMENTS.includes(row.tax_treatment) ? row.tax_treatment : "tax_after_discount",
    max_discount_amount: row.max_discount_amount,
    min_order_amount: row.min_order_amount,
    is_active: row.is_active === undefined ? true : Boolean(Number(row.is_active)),
    targets: [
      {
        target_type: "payment_type",
        target_id: String(row.payment_method_id),
      },
    ],
    conditions: [],
  }));
}

/**
 * Attach the chosen payment method to the lines so the engine can match the
 * `payment_type` scope.
 *
 * @param {Array} lines
 * @param {number|null} paymentMethodId
 * @returns {Array}
 */
function withPaymentMethod(lines, paymentMethodId) {
  const id = paymentMethodId ? String(paymentMethodId) : null;
  return (lines || []).map((line) => ({ ...line, payment_type_id: id }));
}

/* -------------------------------------------------------------------------- */
/* CRUD                                                                         */
/* -------------------------------------------------------------------------- */

/**
 * List the payment method discounts of a tenant.
 * @param {number} tenantId
 * @param {{payment_method_id?:number, is_active?:number}} [filters]
 */
async function listPaymentMethodDiscountsDB(tenantId, filters = {}) {
  const where = ["d.tenant_id = ?"];
  const params = [tenantId];

  if (filters.payment_method_id) {
    where.push("d.payment_method_id = ?");
    params.push(Number(filters.payment_method_id));
  }
  if (filters.is_active !== undefined && filters.is_active !== null && filters.is_active !== "") {
    where.push("d.is_active = ?");
    params.push(Number(filters.is_active) ? 1 : 0);
  }

  return query(
    `SELECT d.id, d.tenant_id, d.payment_method_id, d.name, d.description, d.type, d.value,
            d.max_discount_amount, d.min_order_amount, d.tax_treatment, d.stacking_mode,
            d.priority, d.is_active, d.created_at, d.updated_at,
            pm.title AS payment_method_title, pm.code AS payment_method_code
       FROM payment_method_discounts d
       LEFT JOIN payment_methods pm ON pm.id = d.payment_method_id AND pm.tenant_id = d.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY d.payment_method_id ASC, d.priority ASC, d.id ASC`,
    params
  );
}

/**
 * Read one payment method discount.
 * @param {number} tenantId
 * @param {number} id
 */
async function getPaymentMethodDiscountDB(tenantId, id) {
  const row = await queryOne(
    `SELECT id, tenant_id, payment_method_id, name, description, type, value,
            max_discount_amount, min_order_amount, tax_treatment, stacking_mode, priority,
            is_active, created_at, updated_at
       FROM payment_method_discounts
      WHERE id = ? AND tenant_id = ?`,
    [id, tenantId]
  );
  if (!row) throw AppError.notFound("PAYMENT_METHOD_DISCOUNT_NOT_FOUND", "Payment method discount not found");
  return row;
}

/**
 * The active payment method discounts of a method.
 * @param {number} tenantId
 * @param {number} paymentMethodId
 */
async function loadPaymentMethodDiscountsDB(tenantId, paymentMethodId) {
  if (!paymentMethodId) return [];
  return query(
    `SELECT id, tenant_id, payment_method_id, name, description, type, value,
            max_discount_amount, min_order_amount, tax_treatment, stacking_mode, priority, is_active
       FROM payment_method_discounts
      WHERE tenant_id = ? AND payment_method_id = ? AND is_active = 1
      ORDER BY priority ASC, id ASC`,
    [tenantId, Number(paymentMethodId)]
  );
}

/**
 * Create a payment method discount.
 * @param {number} tenantId
 * @param {object} data
 */
async function createPaymentMethodDiscountDB(tenantId, data = {}) {
  const name = String(data.name || "").trim();
  if (!name) throw AppError.badRequest("VALIDATION_ERROR", "name is required");

  const paymentMethodId = Number(data.payment_method_id);
  if (!Number.isInteger(paymentMethodId) || paymentMethodId <= 0) {
    throw AppError.badRequest("VALIDATION_ERROR", "payment_method_id is required");
  }

  const method = await queryOne(
    `SELECT id FROM payment_methods WHERE id = ? AND tenant_id = ?`,
    [paymentMethodId, tenantId]
  );
  if (!method) throw AppError.notFound("PAYMENT_METHOD_NOT_FOUND", "Payment method not found");

  const type = DISCOUNT_TYPES.includes(data.type) ? data.type : "percentage";
  const value = Number(data.value) || 0;
  if (value <= 0) throw AppError.badRequest("VALIDATION_ERROR", "value must be greater than zero");
  if (type === "percentage" && value > 100) {
    throw AppError.badRequest("VALIDATION_ERROR", "a percentage discount cannot exceed 100");
  }

  const rows = await query(
    `INSERT INTO payment_method_discounts
       (tenant_id, payment_method_id, name, description, type, value, max_discount_amount,
        min_order_amount, tax_treatment, stacking_mode, priority, is_active, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      tenantId,
      paymentMethodId,
      name,
      data.description || null,
      type,
      value,
      data.max_discount_amount === undefined || data.max_discount_amount === null || data.max_discount_amount === ""
        ? null
        : Number(data.max_discount_amount),
      data.min_order_amount === undefined || data.min_order_amount === null || data.min_order_amount === ""
        ? null
        : Number(data.min_order_amount),
      TAX_TREATMENTS.includes(data.tax_treatment) ? data.tax_treatment : "tax_after_discount",
      ["allow", "prevent", "highest_wins", "priority"].includes(data.stacking_mode)
        ? data.stacking_mode
        : "allow",
      Number(data.priority ?? 100),
      data.is_active === false || data.is_active === 0 ? 0 : 1,
      data.created_by || null,
    ]
  );

  return rows.insertId;
}

/**
 * Update a payment method discount.
 * @param {number} tenantId
 * @param {number} id
 * @param {object} data
 */
async function updatePaymentMethodDiscountDB(tenantId, id, data = {}) {
  const existing = await getPaymentMethodDiscountDB(tenantId, id);

  const name = data.name !== undefined ? String(data.name).trim() : existing.name;
  if (!name) throw AppError.badRequest("VALIDATION_ERROR", "name is required");

  const type = data.type !== undefined ? (DISCOUNT_TYPES.includes(data.type) ? data.type : existing.type) : existing.type;
  const value = data.value !== undefined ? Number(data.value) || 0 : Number(existing.value);
  if (value <= 0) throw AppError.badRequest("VALIDATION_ERROR", "value must be greater than zero");
  if (type === "percentage" && value > 100) {
    throw AppError.badRequest("VALIDATION_ERROR", "a percentage discount cannot exceed 100");
  }

  await query(
    `UPDATE payment_method_discounts
        SET name = ?, description = ?, type = ?, value = ?, max_discount_amount = ?,
            min_order_amount = ?, tax_treatment = ?, stacking_mode = ?, priority = ?, is_active = ?
      WHERE id = ? AND tenant_id = ?`,
    [
      name,
      data.description !== undefined ? data.description : existing.description,
      type,
      value,
      data.max_discount_amount !== undefined
        ? data.max_discount_amount === null || data.max_discount_amount === ""
          ? null
          : Number(data.max_discount_amount)
        : existing.max_discount_amount,
      data.min_order_amount !== undefined
        ? data.min_order_amount === null || data.min_order_amount === ""
          ? null
          : Number(data.min_order_amount)
        : existing.min_order_amount,
      data.tax_treatment !== undefined && TAX_TREATMENTS.includes(data.tax_treatment)
        ? data.tax_treatment
        : existing.tax_treatment,
      data.stacking_mode !== undefined &&
      ["allow", "prevent", "highest_wins", "priority"].includes(data.stacking_mode)
        ? data.stacking_mode
        : existing.stacking_mode,
      data.priority !== undefined ? Number(data.priority) : existing.priority,
      data.is_active !== undefined
        ? data.is_active === false || data.is_active === 0
          ? 0
          : 1
        : existing.is_active,
      id,
      tenantId,
    ]
  );

  return getPaymentMethodDiscountDB(tenantId, id);
}

/**
 * Delete a payment method discount.
 * @param {number} tenantId
 * @param {number} id
 */
async function deletePaymentMethodDiscountDB(tenantId, id) {
  await getPaymentMethodDiscountDB(tenantId, id);
  await query(`DELETE FROM payment_method_discounts WHERE id = ? AND tenant_id = ?`, [id, tenantId]);
  return { deleted: true, id };
}

/* -------------------------------------------------------------------------- */
/* Evaluation                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Evaluate the payment method discounts for a chosen payment method.
 *
 * @param {{lines:Array, discounts:Array, paymentMethodId:number|null, now?:Date, context?:object}} params
 * @returns {object} the discount engine result
 */
function applyPaymentMethodDiscounts({ lines = [], discounts = [], paymentMethodId = null, now, context = {} } = {}) {
  const engineDiscounts = toEngineDiscounts(discounts);
  const scopedLines = withPaymentMethod(lines, paymentMethodId);

  return evaluateDiscounts({
    lines: scopedLines,
    discounts: engineDiscounts,
    now: now instanceof Date ? now : new Date(now || Date.now()),
    context: {
      ...context,
      /* The payment method discounts are automatic — the engine must not
         require them to be requested manually. */
      manualDiscountIds: [],
    },
  });
}

/**
 * Load the payment method discounts of a tenant and evaluate them.
 *
 * @param {number} tenantId
 * @param {{lines:Array, paymentMethodId:number|null, now?:Date, context?:object}} params
 */
async function evaluatePaymentMethodDiscountsDB(tenantId, { lines = [], paymentMethodId = null, now, context = {} } = {}) {
  const discounts = await loadPaymentMethodDiscountsDB(tenantId, paymentMethodId);
  return applyPaymentMethodDiscounts({ lines, discounts, paymentMethodId, now, context });
}

module.exports = {
  DISCOUNT_TYPES,
  TAX_TREATMENTS,
  toEngineDiscounts,
  withPaymentMethod,
  listPaymentMethodDiscountsDB,
  getPaymentMethodDiscountDB,
  loadPaymentMethodDiscountsDB,
  createPaymentMethodDiscountDB,
  updatePaymentMethodDiscountDB,
  deletePaymentMethodDiscountDB,
  applyPaymentMethodDiscounts,
  evaluatePaymentMethodDiscountsDB,
};
