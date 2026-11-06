/**
 * Smart warnings.
 *
 * A rules engine that runs on a sale, a return, a stock movement, a price
 * change or a payment and returns the warnings that deserve a human's
 * attention:
 *
 *   - "the price is 40% below the last sale price"
 *   - "this customer is over their credit limit"
 *   - "this is the third void by this user within an hour"
 *   - "the stock will be negative after this"
 *
 * The rules are PURE functions of `(event, context)` — no database, no clock,
 * no randomness — so they are unit tested directly. The service part persists
 * the warnings and subscribes to the domain events of the POS, which means the
 * POS module itself never has to change.
 */

const { query, queryOne } = require("../db/pool");
const money = require("../utils/money");
const events = require("./events.service");

/* -------------------------------------------------------------------------- */
/* Thresholds                                                                  */
/* -------------------------------------------------------------------------- */

/** The default thresholds of the rules. */
const THRESHOLDS = {
  /** A price below this percentage of the last sale price is suspicious. */
  priceDropPercent: 20,
  /** A discount above this percentage needs a second pair of eyes. */
  discountPercent: 50,
  /** This many voids by the same user inside the window is a pattern. */
  voidCount: 3,
  /** The window of the void rule, in minutes. */
  voidWindowMinutes: 60,
  /** An order outside these hours is off-hours. */
  businessHoursStart: 6,
  businessHoursEnd: 23,
  /** A cash payment above this amount is unusual. */
  largeCashAmount: 50000,
  /** The largest amount that can ever be sensible, in major units. */
  impossibleAmount: 10000000,
};

/**
 * Read a threshold, allowing the platform to override it through the env.
 * @param {string} name
 * @param {number} fallback
 */
function threshold(name, fallback) {
  const raw = process.env[`AI_WARNING_${String(name).toUpperCase()}`];
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/* -------------------------------------------------------------------------- */
/* The rules                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * A warning.
 * @param {string} code
 * @param {string} severity info | warning | critical
 * @param {string} message
 * @param {object} [context]
 */
function warning(code, severity, message, context = {}) {
  return {
    code,
    severity,
    message,
    entityType: context.entityType || null,
    entityId: context.entityId === undefined || context.entityId === null ? null : String(context.entityId),
    context,
  };
}

/**
 * The price rule: the price is far below the price of the last sale.
 * @param {object} context
 * @returns {Array<object>}
 */
function rulePriceBelowLastSale(context = {}) {
  const salePrice = Number(context.price);
  const previousPrice = Number(context.lastSalePrice);
  if (!Number.isFinite(salePrice) || !Number.isFinite(previousPrice) || previousPrice <= 0) return [];

  const currentMinor = money.toMinor(salePrice);
  const previousMinor = money.toMinor(previousPrice);
  if (previousMinor <= 0) return [];

  const dropPercent = Math.round(((previousMinor - currentMinor) / previousMinor) * 10000) / 100;
  const limit = threshold("priceDropPercent", THRESHOLDS.priceDropPercent);
  if (dropPercent < limit) return [];

  return [
    warning(
      "price_below_last_sale",
      dropPercent >= limit * 2 ? "critical" : "warning",
      `The price is ${dropPercent}% below the last sale price (${previousPrice}).`,
      { ...context, dropPercent }
    ),
  ];
}

/**
 * The credit rule: the customer is over their credit limit.
 * @param {object} context
 * @returns {Array<object>}
 */
function ruleCreditLimitExceeded(context = {}) {
  const limit = Number(context.creditLimit);
  const outstanding = Number(context.outstandingBalance);
  if (!Number.isFinite(limit) || limit <= 0 || !Number.isFinite(outstanding)) return [];
  if (outstanding <= limit) return [];

  return [
    warning(
      "credit_limit_exceeded",
      "critical",
      `The customer is over their credit limit (${outstanding} outstanding, limit ${limit}).`,
      { ...context, outstandingBalance: outstanding, creditLimit: limit }
    ),
  ];
}

/**
 * The void rule: this user has voided too often inside the window.
 * @param {object} context
 * @returns {Array<object>}
 */
function ruleRepeatedVoids(context = {}) {
  const count = Number(context.voidCount);
  const limit = threshold("voidCount", THRESHOLDS.voidCount);
  if (!Number.isFinite(count) || count < limit) return [];

  const windowMinutes = threshold("voidWindowMinutes", THRESHOLDS.voidWindowMinutes);
  return [
    warning(
      "repeated_voids",
      count >= limit + 2 ? "critical" : "warning",
      `This is the ${count}${count === limit ? "rd" : "th"} void by this user within ${windowMinutes} minutes.`,
      { ...context, voidCount: count, windowMinutes }
    ),
  ];
}

/**
 * The stock rule: the stock goes negative after this movement.
 * @param {object} context
 * @returns {Array<object>}
 */
function ruleNegativeStock(context = {}) {
  const quantity = Number(context.stockQuantity);
  const change = Number(context.quantityChange);
  if (!Number.isFinite(quantity) || !Number.isFinite(change)) return [];

  const remaining = Math.round((quantity + change) * 10000) / 10000;
  if (remaining >= 0) return [];

  return [
    warning(
      "negative_stock",
      "critical",
      `The stock becomes negative after this movement (${remaining} left).`,
      { ...context, remainingStock: remaining }
    ),
  ];
}

/**
 * The discount rule: the discount is unusually large.
 * @param {object} context
 * @returns {Array<object>}
 */
function ruleExcessiveDiscount(context = {}) {
  const percent = Number(context.discountPercent);
  if (!Number.isFinite(percent)) return [];
  const limit = threshold("discountPercent", THRESHOLDS.discountPercent);
  if (percent <= limit) return [];

  return [
    warning(
      "excessive_discount",
      percent >= limit * 2 ? "critical" : "warning",
      `A discount of ${percent}% was applied.`,
      { ...context, discountPercent: percent }
    ),
  ];
}

/**
 * The amount rule: the amount can never be right.
 * @param {object} context
 * @returns {Array<object>}
 */
function ruleImpossibleAmount(context = {}) {
  const amount = Number(context.amount);
  if (!Number.isFinite(amount)) return [];

  if (amount < 0) {
    return [
      warning("impossible_amount", "critical", `The amount ${amount} is negative.`, { ...context, amount }),
    ];
  }

  const limit = threshold("impossibleAmount", THRESHOLDS.impossibleAmount);
  if (amount > limit) {
    return [
      warning(
        "impossible_amount",
        "critical",
        `The amount ${amount} is beyond every plausible order value.`,
        { ...context, amount }
      ),
    ];
  }

  return [];
}

/**
 * The off-hours rule: the sale happened outside the opening hours.
 * @param {object} context
 * @returns {Array<object>}
 */
function ruleOffHoursSale(context = {}) {
  const hour = Number(context.hour);
  if (!Number.isFinite(hour) || hour < 0 || hour > 23) return [];

  const start = threshold("businessHoursStart", THRESHOLDS.businessHoursStart);
  const end = threshold("businessHoursEnd", THRESHOLDS.businessHoursEnd);
  if (hour >= start && hour <= end) return [];

  return [
    warning(
      "off_hours_sale",
      "warning",
      `This transaction happened at ${hour}:00, outside the business hours (${start}:00 - ${end}:00).`,
      { ...context, hour }
    ),
  ];
}

/**
 * The large cash rule: a suspiciously large cash payment.
 * @param {object} context
 * @returns {Array<object>}
 */
function ruleLargeCashPayment(context = {}) {
  const amount = Number(context.amount);
  const method = String(context.methodType || "").toLowerCase();
  if (method !== "cash" || !Number.isFinite(amount)) return [];

  const limit = threshold("largeCashAmount", THRESHOLDS.largeCashAmount);
  if (amount <= limit) return [];

  return [
    warning(
      "large_cash_payment",
      "warning",
      `A cash payment of ${amount} was taken.`,
      { ...context, amount }
    ),
  ];
}

/**
 * The duplicate payment rule: the same invoice was paid twice.
 * @param {object} context
 * @returns {Array<object>}
 */
function ruleDuplicatePayment(context = {}) {
  if (!context.duplicatePayment) return [];
  return [
    warning(
      "duplicate_payment",
      "critical",
      "This invoice has already been paid — the payment looks like a duplicate.",
      { ...context }
    ),
  ];
}

/**
 * The refund rule: the refund is bigger than the payment.
 * @param {object} context
 * @returns {Array<object>}
 */
function ruleRefundTooLarge(context = {}) {
  const amount = Number(context.amount);
  const paid = Number(context.paidAmount);
  if (!Number.isFinite(amount) || !Number.isFinite(paid) || paid <= 0) return [];
  if (amount <= paid) return [];

  return [
    warning(
      "refund_exceeds_payment",
      "critical",
      `The refund of ${amount} is bigger than the payment of ${paid}.`,
      { ...context, amount, paidAmount: paid }
    ),
  ];
}

/**
 * Every rule of the engine.
 */
const RULES = [
  rulePriceBelowLastSale,
  ruleCreditLimitExceeded,
  ruleRepeatedVoids,
  ruleNegativeStock,
  ruleExcessiveDiscount,
  ruleImpossibleAmount,
  ruleOffHoursSale,
  ruleLargeCashPayment,
  ruleDuplicatePayment,
  ruleRefundTooLarge,
];

/**
 * Run every rule against a context.
 *
 * @param {object} context
 * @returns {Array<object>} the warnings
 */
function runWarningRules(context = {}) {
  const warnings = [];
  for (const rule of RULES) {
    const produced = rule(context);
    if (Array.isArray(produced)) warnings.push(...produced);
  }
  return warnings;
}

/**
 * Run the rules for a named event.
 *
 * @param {string} event the event name, e.g. "sale", "return", "stock", "price", "payment"
 * @param {object} context
 * @returns {Array<object>}
 */
function evaluateWarnings(event, context = {}) {
  const name = String(event || "").toLowerCase();
  const warnings = runWarningRules(context);

  if (!name) return warnings;
  if (name.includes("return") || name.includes("refund")) {
    return warnings.filter((entry) =>
      ["refund_exceeds_payment", "impossible_amount", "duplicate_payment"].includes(entry.code)
    );
  }
  if (name.includes("stock")) {
    return warnings.filter((entry) => entry.code === "negative_stock");
  }
  if (name.includes("price")) {
    return warnings.filter((entry) => entry.code === "price_below_last_sale");
  }
  return warnings;
}

/* -------------------------------------------------------------------------- */
/* Persistence                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Store the warnings of an event.
 * @param {number} tenantId
 * @param {Array<object>} warnings
 * @returns {Promise<Array<number>>} the ids of the stored rows
 */
async function persistWarnings(tenantId, warnings = []) {
  const ids = [];
  for (const entry of warnings) {
    try {
      const row = await queryOne(
        `INSERT INTO ai_warnings
           (tenant_id, rule_code, severity, message, entity_type, entity_id, context)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          tenantId,
          entry.code,
          entry.severity,
          String(entry.message).slice(0, 500),
          entry.entityType || null,
          entry.entityId || null,
          JSON.stringify(entry.context || {}),
        ]
      );
      if (row?.id) ids.push(row.id);
    } catch (error) {
      console.error("[ai-warnings] could not store a warning:", error.message);
    }
  }
  return ids;
}

/**
 * The warnings of a tenant.
 * @param {number} tenantId
 * @param {object} [filters] { acknowledged, severity, ruleCode, limit, offset }
 * @returns {Promise<Array<object>>}
 */
async function listWarnings(tenantId, filters = {}) {
  const where = ["tenant_id = ?"];
  const params = [tenantId];

  if (filters.acknowledged !== undefined && filters.acknowledged !== null && filters.acknowledged !== "") {
    where.push("is_acknowledged = ?");
    params.push(Number(filters.acknowledged) ? 1 : 0);
  }
  if (filters.severity) {
    where.push("severity = ?");
    params.push(String(filters.severity));
  }
  if (filters.ruleCode) {
    where.push("rule_code = ?");
    params.push(String(filters.ruleCode));
  }

  const limit = Math.min(Math.max(Number(filters.limit) || 50, 1), 200);
  const offset = Math.max(Number(filters.offset) || 0, 0);

  const rows = await query(
    `SELECT id, tenant_id, rule_code, severity, message, entity_type, entity_id, context,
            is_acknowledged, acknowledged_by, acknowledged_at, created_at
       FROM ai_warnings
      WHERE ${where.join(" AND ")}
      ORDER BY created_at DESC, id DESC
      LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );

  return rows.map((row) => ({ ...row, context: safeParse(row.context) }));
}

/**
 * Acknowledge a warning.
 * @param {number} tenantId
 * @param {number} id
 * @param {string} username
 * @returns {Promise<boolean>}
 */
async function acknowledgeWarning(tenantId, id, username) {
  const result = await query(
    `UPDATE ai_warnings
        SET is_acknowledged = 1, acknowledged_by = ?, acknowledged_at = CURRENT_TIMESTAMP
      WHERE tenant_id = ? AND id = ?`,
    [username || null, tenantId, id]
  );
  return affectedRows(result) > 0;
}

/**
 * The number of rows a write touched.
 *
 * The MySQL driver reports it as `affectedRows`; a driver that does not report
 * it is treated as "the statement ran".
 *
 * @param {*} result
 * @returns {number}
 */
function affectedRows(result) {
  if (result && typeof result.affectedRows === "number") return result.affectedRows;
  return 1;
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

/* -------------------------------------------------------------------------- */
/* The event subscribers                                                       */
/* -------------------------------------------------------------------------- */

/** The domain events the warning engine listens to. */
const SUBSCRIBED_EVENTS = [
  "order.created",
  "order.voided",
  "order_item.voided",
  "payment.captured",
  "payment.settled",
  "payment.refunded",
  "refund.requested",
  "order.status_changed",
];

let subscribersRegistered = false;

/**
 * Build the context of an event out of its payload.
 *
 * The payloads of the platform are thin, so the rules run on whatever the
 * event carries. A rule that has no data simply does not fire.
 *
 * @param {string} eventName
 * @param {object} payload
 * @returns {object}
 */
function contextFromEvent(eventName, payload = {}) {
  const context = { ...payload };
  context.entityType = payload.entity_type || payload.order_type || eventName.split(".")[0];
  context.entityId = payload.entity_id || payload.order_id || payload.payment_id || null;
  context.username = payload.username || payload.created_by || null;
  context.amount = payload.amount ?? payload.total ?? null;
  context.methodType = payload.method_type || payload.payment_type || null;
  context.hour = payload.hour === undefined ? null : payload.hour;
  return context;
}

/**
 * Handle one domain event: run the rules and store the warnings.
 *
 * @param {string} eventName
 * @param {object} payload
 * @returns {Promise<Array<object>>}
 */
async function handleEvent(eventName, payload = {}) {
  const tenantId = payload.tenant_id;
  if (!tenantId) return [];

  const context = contextFromEvent(eventName, payload);
  const warnings = evaluateWarnings(eventName, context);
  if (!warnings.length) return [];

  await persistWarnings(tenantId, warnings);
  return warnings;
}

/**
 * Subscribe the warning engine to the domain events.
 * Safe to call more than once.
 */
function registerEventSubscribers() {
  if (subscribersRegistered) return;
  subscribersRegistered = true;

  for (const eventName of SUBSCRIBED_EVENTS) {
    events.on(
      eventName,
      async (payload) => {
        try {
          await handleEvent(eventName, payload || {});
        } catch (error) {
          console.error(`[ai-warnings] handler for "${eventName}" failed:`, error.message);
        }
      },
      { name: `ai-warnings:${eventName}`, priority: 300 }
    );
  }
}

registerEventSubscribers();

module.exports = {
  THRESHOLDS,
  SUBSCRIBED_EVENTS,
  RULES,
  // pure helpers
  threshold,
  runWarningRules,
  evaluateWarnings,
  rulePriceBelowLastSale,
  ruleCreditLimitExceeded,
  ruleRepeatedVoids,
  ruleNegativeStock,
  ruleExcessiveDiscount,
  ruleImpossibleAmount,
  ruleOffHoursSale,
  ruleLargeCashPayment,
  ruleDuplicatePayment,
  ruleRefundTooLarge,
  // service
  persistWarnings,
  listWarnings,
  acknowledgeWarning,
  contextFromEvent,
  handleEvent,
  registerEventSubscribers,
};
