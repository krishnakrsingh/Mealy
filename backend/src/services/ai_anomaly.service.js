/**
 * Anomaly and duplicate-transaction detection.
 *
 * The rules are PURE functions over a plain data set, so they can be tested
 * without a database:
 *
 *   - duplicate payments (the same invoice paid twice)
 *   - identical orders inside a short window
 *   - abnormal discount usage
 *   - refund spikes
 *   - off-hours transactions
 *   - impossible amounts
 *
 * The service loads the data, runs the rules, stores the anomalies and sends
 * one notification per anomaly.
 */

const crypto = require("crypto");

const { query, queryOne } = require("../db/pool");
const events = require("./events.service");
const notifications = require("./notification.service");

/* -------------------------------------------------------------------------- */
/* Thresholds                                                                  */
/* -------------------------------------------------------------------------- */

/** The default thresholds of the detector. */
const THRESHOLDS = {
  /** Two payments of the same invoice closer than this are duplicates. */
  duplicatePaymentWindowMs: 5 * 60 * 1000,
  /** Two identical orders closer than this are duplicates. */
  duplicateOrderWindowMs: 2 * 60 * 1000,
  /** A discount percentage above this is abnormal. */
  abnormalDiscountPercent: 50,
  /** A refund total above this multiple of the baseline is a spike. */
  refundSpikeFactor: 3,
  /** The minimum refund total before a spike is reported. */
  refundSpikeMinimum: 1000,
  /** Transactions outside these hours are off-hours. */
  businessHoursStart: 6,
  businessHoursEnd: 23,
  /** An amount beyond this can never be right. */
  impossibleAmount: 10000000,
};

/**
 * Read a threshold, allowing the platform to override it through the env.
 * @param {string} name
 * @param {number} fallback
 */
function threshold(name, fallback) {
  const raw = process.env[`AI_ANOMALY_${String(name).toUpperCase()}`];
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                */
/* -------------------------------------------------------------------------- */

/**
 * A number, never NaN.
 * @param {*} value
 */
function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/**
 * The timestamp of a record, as milliseconds.
 * @param {object} record
 */
function timeOf(record) {
  const raw = record && (record.created_at || record.paid_at || record.detected_at || record.date);
  if (!raw) return 0;
  const value = raw instanceof Date ? raw.getTime() : Date.parse(String(raw).replace(" ", "T"));
  return Number.isFinite(value) ? value : 0;
}

/**
 * The stable fingerprint of an anomaly.
 * @param {object} anomaly
 * @param {string} [bucket] a time bucket, e.g. the day
 */
function fingerprintOf(anomaly, bucket = "") {
  const raw = [
    anomaly.type,
    anomaly.entityType || "",
    anomaly.entityId || "",
    bucket,
  ].join("|");
  return crypto.createHash("sha1").update(raw).digest("hex");
}

/**
 * Build an anomaly.
 * @param {object} entry
 * @returns {object}
 */
function anomaly(entry) {
  const built = {
    type: entry.type,
    severity: entry.severity || "warning",
    score: Math.round(num(entry.score) * 100) / 100,
    entityType: entry.entityType || null,
    entityId: entry.entityId === undefined || entry.entityId === null ? null : String(entry.entityId),
    summary: String(entry.summary || "").slice(0, 500),
    details: entry.details || {},
  };
  built.fingerprint = entry.fingerprint || fingerprintOf(built, entry.bucket || "");
  return built;
}

/**
 * Duplicate payments: the same invoice paid twice with the same amount.
 *
 * @param {Array<object>} payments { id, invoice_id, order_id, amount, method_type, created_at }
 * @param {object} [options] { windowMs }
 * @returns {Array<object>} the anomalies
 */
function detectDuplicatePayments(payments = [], options = {}) {
  const windowMs = Number(options.windowMs ?? threshold("duplicatePaymentWindowMs", THRESHOLDS.duplicatePaymentWindowMs));
  const byInvoice = new Map();

  for (const payment of payments) {
    const key = payment.invoice_id ? `invoice:${payment.invoice_id}` : payment.order_id ? `order:${payment.order_id}` : null;
    if (!key) continue;
    const list = byInvoice.get(key) || [];
    list.push(payment);
    byInvoice.set(key, list);
  }

  const found = [];
  for (const [key, list] of byInvoice.entries()) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => timeOf(a) - timeOf(b));

    for (let i = 1; i < sorted.length; i += 1) {
      const previous = sorted[i - 1];
      const current = sorted[i];
      const gap = timeOf(current) - timeOf(previous);
      if (gap > windowMs) continue;
      if (num(current.amount) !== num(previous.amount)) continue;

      found.push(
        anomaly({
          type: "duplicate_payment",
          severity: "critical",
          score: 100,
          entityType: key.split(":")[0],
          entityId: key.split(":")[1],
          summary: `Payment ${current.id} duplicates payment ${previous.id} (${num(current.amount)}, ${gap} ms apart).`,
          details: {
            payment_id: current.id,
            duplicate_of: previous.id,
            amount: num(current.amount),
            gap_ms: gap,
            method_type: current.method_type || null,
          },
          bucket: new Date(timeOf(current)).toISOString().slice(0, 10),
        })
      );
    }
  }

  return found;
}

/**
 * Identical orders: the same items for the same total inside a short window.
 *
 * @param {Array<object>} orders { id, total, item_count, item_signature, created_at }
 * @param {object} [options] { windowMs }
 * @returns {Array<object>} the anomalies
 */
function detectIdenticalOrders(orders = [], options = {}) {
  const windowMs = Number(options.windowMs ?? threshold("duplicateOrderWindowMs", THRESHOLDS.duplicateOrderWindowMs));
  const bySignature = new Map();

  for (const order of orders) {
    const signature = order.item_signature || `${order.total}|${order.item_count}`;
    const list = bySignature.get(signature) || [];
    list.push(order);
    bySignature.set(signature, list);
  }

  const found = [];
  for (const list of bySignature.values()) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => timeOf(a) - timeOf(b));

    for (let i = 1; i < sorted.length; i += 1) {
      const previous = sorted[i - 1];
      const current = sorted[i];
      const gap = timeOf(current) - timeOf(previous);
      if (gap > windowMs) continue;

      found.push(
        anomaly({
          type: "identical_order",
          severity: "warning",
          score: 80,
          entityType: "order",
          entityId: current.id,
          summary: `Order ${current.id} repeats order ${previous.id} (${gap} ms apart).`,
          details: {
            order_id: current.id,
            duplicate_of: previous.id,
            total: num(current.total),
            gap_ms: gap,
          },
          bucket: new Date(timeOf(current)).toISOString().slice(0, 10),
        })
      );
    }
  }

  return found;
}

/**
 * Abnormal discount usage.
 *
 * @param {Array<object>} discounts { discount_amount, value, type, created_by, order_id, created_at }
 * @param {object} [options] { maxPercent }
 * @returns {Array<object>} the anomalies
 */
function detectAbnormalDiscountUsage(discounts = [], options = {}) {
  const maxPercent = Number(options.maxPercent ?? threshold("abnormalDiscountPercent", THRESHOLDS.abnormalDiscountPercent));
  const found = [];

  for (const discount of discounts) {
    const percent = Number(
      discount.percent !== undefined
        ? discount.percent
        : String(discount.type || "").toLowerCase() === "percentage"
          ? discount.value
          : 0
    );
    if (percent <= maxPercent) continue;

    found.push(
      anomaly({
        type: "abnormal_discount",
        severity: percent >= maxPercent * 2 ? "critical" : "warning",
        score: Math.min(100, percent),
        entityType: "discount",
        entityId: discount.id || discount.order_id || null,
        summary: `A discount of ${percent}% was applied on order ${discount.order_id}.`,
        details: {
          order_id: discount.order_id || null,
          discount_amount: num(discount.discount_amount),
          percent,
          created_by: discount.created_by || null,
        },
        bucket: String(discount.created_at || "").slice(0, 10),
      })
    );
  }

  return found;
}

/**
 * A refund spike: the refunds of a period are far above the baseline.
 *
 * @param {Array<object>} refunds { amount, created_at }
 * @param {object} [options] { baseline, factor, minimum }
 * @returns {Array<object>} the anomalies
 */
function detectRefundSpike(refunds = [], options = {}) {
  const factor = Number(options.factor ?? threshold("refundSpikeFactor", THRESHOLDS.refundSpikeFactor));
  const minimum = Number(options.minimum ?? threshold("refundSpikeMinimum", THRESHOLDS.refundSpikeMinimum));
  const baseline = num(options.baseline);

  const refundSum = refunds.reduce((sum, refund) => sum + num(refund.amount), 0);
  if (refundSum < minimum) return [];
  if (baseline <= 0) return [];

  const ratio = refundSum / baseline;
  if (ratio < factor) return [];

  return [
    anomaly({
      type: "refund_spike",
      severity: ratio >= factor * 2 ? "critical" : "warning",
      score: Math.min(100, Math.round(ratio * 20)),
      entityType: "refund",
      entityId: null,
      summary: `The refunds total ${refundSum}, which is ${Math.round(ratio * 100) / 100} times the baseline of ${baseline}.`,
      details: { refund_total: refundSum, baseline, ratio: Math.round(ratio * 100) / 100, refund_count: refunds.length },
      bucket: "",
    }),
  ];
}

/**
 * Off-hours transactions.
 *
 * @param {Array<object>} transactions { id, amount, created_at, hour }
 * @param {object} [options] { startHour, endHour }
 * @returns {Array<object>} the anomalies
 */
function detectOffHoursTransactions(transactions = [], options = {}) {
  const startHour = Number(options.startHour ?? threshold("businessHoursStart", THRESHOLDS.businessHoursStart));
  const endHour = Number(options.endHour ?? threshold("businessHoursEnd", THRESHOLDS.businessHoursEnd));

  const found = [];
  for (const transaction of transactions) {
    const hour = Number(transaction.hour);
    if (!Number.isFinite(hour) || hour < 0 || hour > 23) continue;
    if (hour >= startHour && hour <= endHour) continue;

    found.push(
      anomaly({
        type: "off_hours_transaction",
        severity: "warning",
        score: 60,
        entityType: "transaction",
        entityId: transaction.id || null,
        summary: `A transaction of ${num(transaction.amount)} happened at ${hour}:00, outside the business hours.`,
        details: { amount: num(transaction.amount), hour, created_at: transaction.created_at || null },
        bucket: String(transaction.created_at || "").slice(0, 10),
      })
    );
  }

  return found;
}

/**
 * Impossible amounts: negative or absurd.
 *
 * @param {Array<object>} transactions { id, amount, created_at }
 * @param {object} [options] { maxAmount }
 * @returns {Array<object>} the anomalies
 */
function detectImpossibleAmounts(transactions = [], options = {}) {
  const maxAmount = Number(options.maxAmount ?? threshold("impossibleAmount", THRESHOLDS.impossibleAmount));
  const found = [];

  for (const transaction of transactions) {
    const amount = num(transaction.amount);
    if (amount >= 0 && amount <= maxAmount) continue;

    found.push(
      anomaly({
        type: "impossible_amount",
        severity: "critical",
        score: 100,
        entityType: "transaction",
        entityId: transaction.id || null,
        summary: `A transaction carries the impossible amount ${amount}.`,
        details: { amount, created_at: transaction.created_at || null },
        bucket: String(transaction.created_at || "").slice(0, 10),
      })
    );
  }

  return found;
}

/**
 * Run every rule against a data set.
 *
 * @param {object} dataset { payments, orders, discounts, refunds, transactions }
 * @param {object} [options]
 * @returns {Array<object>} the anomalies
 */
function evaluateAnomalies(dataset = {}, options = {}) {
  return [
    ...detectDuplicatePayments(dataset.payments || [], options),
    ...detectIdenticalOrders(dataset.orders || [], options),
    ...detectAbnormalDiscountUsage(dataset.discounts || [], options),
    ...detectRefundSpike(dataset.refunds || [], options),
    ...detectOffHoursTransactions(dataset.transactions || [], options),
    ...detectImpossibleAmounts(dataset.transactions || [], options),
  ];
}

/* -------------------------------------------------------------------------- */
/* The service                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Load the data of the last hours.
 * @param {number} tenantId
 * @param {object} [options] { hours }
 * @returns {Promise<object>}
 */
async function loadDataset(tenantId, options = {}) {
  const hours = Math.min(Math.max(Number(options.hours) || 24, 1), 720);

  const payments = await query(
    `SELECT p.id, p.invoice_id, p.order_id, p.amount, p.method_type, p.status, p.created_at
       FROM payments p
      WHERE p.tenant_id = ? AND p.created_at >= DATE_SUB(NOW(), INTERVAL ? HOUR)
      ORDER BY p.created_at ASC`,
    [tenantId, hours]
  );

  const orders = await query(
    `SELECT o.id, o.token_no, o.created_by, o.date AS created_at,
            COALESCE(i.total, 0) AS total,
            COALESCE((SELECT COUNT(*) FROM order_items oi
                       WHERE oi.tenant_id = o.tenant_id AND oi.order_id = o.id AND oi.status <> 'cancelled'), 0) AS item_count,
            COALESCE((SELECT GROUP_CONCAT(CONCAT(oi.item_id, 'x', oi.quantity) ORDER BY oi.item_id)
                        FROM order_items oi
                       WHERE oi.tenant_id = o.tenant_id AND oi.order_id = o.id AND oi.status <> 'cancelled'), '') AS item_signature
       FROM orders o
       LEFT JOIN invoices i ON i.id = o.invoice_id AND i.tenant_id = o.tenant_id
      WHERE o.tenant_id = ? AND o.date >= DATE_SUB(NOW(), INTERVAL ? HOUR)
      ORDER BY o.date ASC`,
    [tenantId, hours]
  );

  const discounts = await query(
    `SELECT od.id, od.order_id, od.type, od.value, od.discount_amount, od.created_by, od.created_at
       FROM order_discounts od
      WHERE od.tenant_id = ? AND od.created_at >= DATE_SUB(NOW(), INTERVAL ? HOUR)
      ORDER BY od.created_at ASC`,
    [tenantId, hours]
  );

  const refunds = await query(
    `SELECT r.id, r.payment_id, r.amount, r.status, r.created_at
       FROM payment_refunds r
      WHERE r.tenant_id = ? AND r.created_at >= DATE_SUB(NOW(), INTERVAL ? HOUR)
      ORDER BY r.created_at ASC`,
    [tenantId, hours]
  );

  const transactions = await query(
    `SELECT i.id AS invoice_id, i.total AS amount, i.created_at, HOUR(i.created_at) AS hour
       FROM invoices i
      WHERE i.tenant_id = ? AND i.created_at >= DATE_SUB(NOW(), INTERVAL ? HOUR)
      ORDER BY i.created_at ASC`,
    [tenantId, hours]
  );

  const baselineRow = await queryOne(
    `SELECT COALESCE(AVG(daily_total), 0) AS baseline FROM (
       SELECT DATE(created_at) AS day, SUM(amount) AS daily_total
         FROM payments
        WHERE tenant_id = ? AND status = 'captured' AND created_at >= DATE_SUB(NOW(), INTERVAL 60 DAY)
        GROUP BY DATE(created_at)
     ) days`,
    [tenantId]
  );

  return {
    payments,
    orders,
    discounts: discounts.map((discount) => ({
      ...discount,
      percent: discount.type === "percentage" ? num(discount.value) : 0,
    })),
    refunds,
    transactions,
    refundBaseline: num(baselineRow?.baseline),
  };
}

/**
 * Detect, store and announce the anomalies of a tenant.
 *
 * @param {number} tenantId
 * @param {object} [options] { hours, notify }
 * @returns {Promise<Array<object>>}
 */
async function scanAnomalies(tenantId, options = {}) {
  const dataset = await loadDataset(tenantId, options);
  const found = evaluateAnomalies(dataset, {
    baseline: dataset.refundBaseline,
  });

  const stored = [];
  for (const entry of found) {
    try {
      const row = await queryOne(
        `INSERT INTO ai_anomalies
           (tenant_id, anomaly_type, severity, score, entity_type, entity_id, summary, details, fingerprint, detected_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())
         ON DUPLICATE KEY UPDATE score = VALUES(score), summary = VALUES(summary), detected_at = VALUES(detected_at)`,
        [
          tenantId,
          entry.type,
          entry.severity,
          entry.score,
          entry.entityType,
          entry.entityId,
          entry.summary,
          JSON.stringify(entry.details || {}),
          entry.fingerprint,
        ]
      );
      stored.push({ ...entry, id: row?.id || null });
    } catch (error) {
      console.error("[ai-anomaly] could not store an anomaly:", error.message);
      stored.push(entry);
    }
  }

  if (options.notify !== false) {
    await notifyAnomalies(tenantId, stored);
  }

  return stored;
}

/**
 * Send one notification per anomaly.
 * @param {number} tenantId
 * @param {Array<object>} anomalies
 */
async function notifyAnomalies(tenantId, anomalies = []) {
  for (const entry of anomalies) {
    try {
      await notifications.notify(tenantId, {
        type: "ai_anomaly",
        eventKey: "ai.anomaly_detected",
        severity: entry.severity === "critical" ? "error" : "warning",
        title: `Anomaly detected: ${entry.type.replace(/_/g, " ")}`,
        body: entry.summary,
        entityType: entry.entityType,
        entityId: entry.entityId,
        dedupeKey: `ai.anomaly:${entry.fingerprint}`,
        channels: ["in_app"],
      });
    } catch (error) {
      console.error("[ai-anomaly] notification failed:", error.message);
    }
  }
}

/**
 * The anomalies of a tenant.
 * @param {number} tenantId
 * @param {object} [filters] { type, severity, limit, offset }
 * @returns {Promise<Array<object>>}
 */
async function listAnomalies(tenantId, filters = {}) {
  const where = ["tenant_id = ?"];
  const params = [tenantId];

  if (filters.type) {
    where.push("anomaly_type = ?");
    params.push(String(filters.type));
  }
  if (filters.severity) {
    where.push("severity = ?");
    params.push(String(filters.severity));
  }

  const limit = Math.min(Math.max(Number(filters.limit) || 50, 1), 200);
  const offset = Math.max(Number(filters.offset) || 0, 0);

  const rows = await query(
    `SELECT id, tenant_id, anomaly_type, severity, score, entity_type, entity_id, summary,
            details, fingerprint, is_notified, detected_at, created_at
       FROM ai_anomalies
      WHERE ${where.join(" AND ")}
      ORDER BY detected_at DESC, id DESC
      LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );

  return rows.map((row) => ({ ...row, details: safeParse(row.details) }));
}

/**
 * Acknowledge an anomaly.
 * @param {number} tenantId
 * @param {number} id
 * @returns {Promise<boolean>}
 */
async function acknowledgeAnomaly(tenantId, id) {
  const result = await query(
    "UPDATE ai_anomalies SET is_notified = 1 WHERE tenant_id = ? AND id = ?",
    [tenantId, id]
  );
  return affectedRows(result) > 0;
}

/**
 * The number of rows a write touched.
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
/* The event subscriber                                                        */
/* -------------------------------------------------------------------------- */

let subscribersRegistered = false;

/**
 * Subscribe the detector to the payment events, so a duplicate payment is
 * noticed the moment it happens.
 */
function registerEventSubscribers() {
  if (subscribersRegistered) return;
  subscribersRegistered = true;

  events.on(
    "payment.captured",
    async (payload) => {
      try {
        if (!payload || !payload.tenant_id) return;
        const payments = await query(
          `SELECT p.id, p.invoice_id, p.order_id, p.amount, p.method_type, p.status, p.created_at
             FROM payments p
            WHERE p.tenant_id = ? AND p.invoice_id IS NOT NULL
            ORDER BY p.created_at DESC
            LIMIT 50`,
          [payload.tenant_id]
        );
        const found = detectDuplicatePayments(payments);
        for (const entry of found) {
          await queryOne(
            `INSERT INTO ai_anomalies
               (tenant_id, anomaly_type, severity, score, entity_type, entity_id, summary, details, fingerprint, detected_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())
             ON DUPLICATE KEY UPDATE score = VALUES(score), detected_at = VALUES(detected_at)`,
            [
              payload.tenant_id,
              entry.type,
              entry.severity,
              entry.score,
              entry.entityType,
              entry.entityId,
              entry.summary,
              JSON.stringify(entry.details || {}),
              entry.fingerprint,
            ]
          );
        }
      } catch (error) {
        console.error("[ai-anomaly] payment handler failed:", error.message);
      }
    },
    { name: "ai-anomaly:payment.captured", priority: 400 }
  );
}

registerEventSubscribers();

/* -------------------------------------------------------------------------- */
/* The scheduled scan                                                          */
/* -------------------------------------------------------------------------- */

/** The name of the recurring anomaly scan. */
const SCAN_JOB_NAME = "ai.anomaly_scan";

/** How often the scan runs (six hours). */
const SCAN_JOB_INTERVAL_MS = 6 * 60 * 60 * 1000;

/**
 * Scan every tenant that opted into the AI features.
 * @returns {Promise<number>} the number of anomalies found
 */
async function scanAllTenants() {
  const tenants = await query("SELECT id FROM tenants WHERE ai_enabled = 1");
  let found = 0;

  for (const tenant of tenants) {
    const anomalies = await scanAnomalies(tenant.id, { hours: 48 });
    found += anomalies.length;
  }

  return found;
}

/**
 * Register the recurring scan with the job scheduler.
 * Safe to call more than once.
 */
function registerScheduledScan() {
  try {
    const scheduler = require("../jobs/scheduler");
    scheduler.register(SCAN_JOB_NAME, {
      everyMs: SCAN_JOB_INTERVAL_MS,
      handler: scanAllTenants,
      runOnStart: false,
    });
  } catch (error) {
    console.error("[ai-anomaly] could not register the scheduled scan:", error.message);
  }
}

registerScheduledScan();

module.exports = {
  THRESHOLDS,
  SCAN_JOB_NAME,
  SCAN_JOB_INTERVAL_MS,
  // pure helpers
  threshold,
  fingerprintOf,
  detectDuplicatePayments,
  detectIdenticalOrders,
  detectAbnormalDiscountUsage,
  detectRefundSpike,
  detectOffHoursTransactions,
  detectImpossibleAmounts,
  evaluateAnomalies,
  // service
  loadDataset,
  scanAnomalies,
  scanAllTenants,
  notifyAnomalies,
  listAnomalies,
  acknowledgeAnomaly,
  registerEventSubscribers,
  registerScheduledScan,
};
