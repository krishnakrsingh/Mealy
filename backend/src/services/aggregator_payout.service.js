/**
 * Aggregator payouts (FEA-05).
 *
 * Record what an aggregator actually paid out vs what we expected after
 * commission/fees, and report the variance per provider per period.
 *
 * Assumed table `aggregator_payouts` (see schema spec in this header) —
 * code is written against it; no migration file is shipped here.
 *
 *   CREATE TABLE aggregator_payouts (
 *     id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
 *     tenant_id BIGINT UNSIGNED NOT NULL,
 *     provider VARCHAR(32) NOT NULL,
 *     integration_id BIGINT UNSIGNED NULL,
 *     period_start DATE NOT NULL,
 *     period_end DATE NOT NULL,
 *     gross_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
 *     expected_commission DECIMAL(14,2) NOT NULL DEFAULT 0,
 *     expected_fees DECIMAL(14,2) NOT NULL DEFAULT 0,
 *     expected_net DECIMAL(14,2) NOT NULL DEFAULT 0,
 *     actual_received DECIMAL(14,2) NULL DEFAULT NULL,
 *     currency VARCHAR(10) NOT NULL DEFAULT 'INR',
 *     status ENUM('expected','received','disputed') NOT NULL DEFAULT 'expected',
 *     reference VARCHAR(120) NULL,
 *     created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 *     updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 *     PRIMARY KEY (id),
 *     INDEX idx_agg_payout_tenant_provider_period (tenant_id, provider, period_start, period_end)
 *   );
 */

const { query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");
const money = require("../utils/money");

/** Providers (mirror marketplace.service). */
const PROVIDERS = ["zomato", "swiggy", "uber_eats", "glovo", "deliveroo"];

/** Variance above this absolute % is flagged as a gap. */
const VARIANCE_FLAG_PCT = 2;

/**
 * Expected net after commission + fees (major units).
 * @param {{gross:number, commission?:number, fees?:number}} input
 * @returns {number}
 */
function computeExpectedNet({ gross = 0, commission = 0, fees = 0 } = {}) {
  const net = Number(gross || 0) - Number(commission || 0) - Number(fees || 0);
  return Math.round(net * 100) / 100;
}

/**
 * Variance math (pure). `expectedNet` and `actualReceived` in major units.
 * Returns variance + pct + flags (array of gap reasons).
 * @param {{expectedNet:number, actualReceived:number|null|undefined}} input
 * @returns {{expectedNet:number, actualReceived:number|null, variance:number|null, variancePct:number|null, flags:string[]}}
 */
function computePayoutVariance({ expectedNet = 0, actualReceived = null } = {}) {
  const expected = Number(expectedNet || 0);
  if (actualReceived === null || actualReceived === undefined || actualReceived === "") {
    return {
      expectedNet: expected,
      actualReceived: null,
      variance: null,
      variancePct: null,
      flags: ["MISSING_ACTUAL"],
    };
  }
  const actual = Number(actualReceived);
  const variance = Math.round((actual - expected) * 100) / 100;
  const variancePct = expected === 0 ? (variance === 0 ? 0 : null) : Math.round(((variance / expected) * 100) * 100) / 100;
  const flags = [];
  if (variancePct !== null && Math.abs(variancePct) > VARIANCE_FLAG_PCT) flags.push("VARIANCE_ABOVE_THRESHOLD");
  if (variance < 0 && variancePct !== null && Math.abs(variancePct) > VARIANCE_FLAG_PCT) flags.push("SHORT_PAID");
  if (variancePct === null && variance !== 0) flags.push("ZERO_EXPECTED_BUT_PAID");
  return { expectedNet: expected, actualReceived: actual, variance, variancePct, flags };
}

/* Gross recompute (best-effort, pure) ------------------------------------
 *
 * `delivery_orders` stores no order-total column: the money lives on
 * `invoices.total` (via `delivery_orders.invoice_id`) with `order_items`
 * (price × quantity via `delivery_orders.order_id`) as the fallback when
 * there is no invoice yet. `getDeliveredOrderGrossDB` sums those per-order
 * values, `computeGrossFromDeliveryOrders` sums already-fetched rows, and
 * `compareGrossToDelivered` flags a stated gross that disagrees with the
 * recomputed one.
 *
 * This is intentionally warn-only (see the note on `recordAggregatorPayoutDB`
 * for why a hard fail is future work).
 */

/**
 * Sum the gross of delivered aggregator orders (pure).
 * @param {Array<object>} orders rows with `invoice_total` and/or `items_value`
 * @returns {{gross:number, orderCount:number}} gross in major units, 2dp
 */
function computeGrossFromDeliveryOrders(orders = []) {
  const list = Array.isArray(orders) ? orders : [];
  let total = 0;
  for (const order of list) {
    const invoiceTotal = Number(order?.invoice_total ?? 0);
    const itemsValue = Number(order?.items_value ?? 0);
    /* invoice total (incl. tax + delivery-fee line) is authoritative when
       present; otherwise fall back to the line-items sum */
    total += Number.isFinite(invoiceTotal) && invoiceTotal > 0 ? invoiceTotal : itemsValue;
  }
  return { gross: money.toMajor(money.toMinor(total)), orderCount: list.length };
}

/**
 * Compare a stated gross against the recomputed gross (pure).
 * @param {{statedGross:number, recomputedGross:number, orderCount:number, thresholdPct?:number}} input
 * @returns {{match:boolean, delta:number, deltaPct:number|null, flags:string[]}}
 */
function compareGrossToDelivered({ statedGross = 0, recomputedGross = 0, orderCount = 0, thresholdPct } = {}) {
  const stated = Number(statedGross || 0);
  const recomputed = Number(recomputedGross || 0);
  const threshold = Number(thresholdPct ?? VARIANCE_FLAG_PCT);
  const delta = Math.round((stated - recomputed) * 100) / 100;
  const flags = [];
  if (!orderCount) {
    flags.push("NO_DELIVERED_ORDERS");
    return { match: true, delta, deltaPct: null, flags };
  }
  const deltaPct = recomputed === 0
    ? (delta === 0 ? 0 : null)
    : Math.round(((delta / recomputed) * 100) * 100) / 100;
  if (Math.abs(delta) > 0.01 && (deltaPct === null || Math.abs(deltaPct) > threshold)) {
    flags.push("GROSS_MISMATCH");
  }
  return { match: flags.length === 0, delta, deltaPct, flags };
}

/**
 * Delivered aggregator orders for a provider in a period (DB).
 * Returns rows of `{ id, order_id, invoice_id, invoice_total, items_value }`.
 * @param {number} tenantId
 * @param {string} provider
 * @param {string} periodStart "YYYY-MM-DD"
 * @param {string} periodEnd "YYYY-MM-DD"
 * @returns {Promise<Array<object>>}
 */
async function getDeliveredOrderGrossDB(tenantId, provider, periodStart, periodEnd) {
  return query(
    `SELECT d.id, d.order_id, d.invoice_id, d.delivered_at,
            COALESCE(i.total, 0) AS invoice_total,
            COALESCE(oi.items_value, 0) AS items_value
       FROM delivery_orders d
       LEFT JOIN invoices i ON i.id = d.invoice_id AND i.tenant_id = d.tenant_id
       LEFT JOIN (
              SELECT order_id, SUM(price * quantity) AS items_value
                FROM order_items GROUP BY order_id
            ) oi ON oi.order_id = d.order_id
      WHERE d.tenant_id = ? AND d.channel = 'aggregator' AND d.aggregator = ?
        AND d.status = 'delivered'
        AND DATE(d.delivered_at) BETWEEN ? AND ?
      ORDER BY d.id ASC`,
    [Number(tenantId), String(provider).toLowerCase(), String(periodStart).slice(0, 10), String(periodEnd).slice(0, 10)]
  );
}

/**
 * Aggregate stored payout rows into a per-provider per-period report (pure).
 * @param {Array<object>} rows aggregator_payouts rows
 * @param {{variabilityThresholdPct?:number}} [opts]
 * @returns {{rows:Array<object>, gaps:Array<object>}}
 */
function buildVarianceReport(rows = [], opts = {}) {
  const threshold = Number(opts.variabilityThresholdPct ?? VARIANCE_FLAG_PCT);
  const groups = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const key = `${String(row.provider || "").toLowerCase()}|${String(row.period_start || "").slice(0, 10)}|${String(row.period_end || "").slice(0, 10)}`;
    if (!groups.has(key)) {
      groups.set(key, {
        provider: String(row.provider || "").toLowerCase(),
        period_start: String(row.period_start || "").slice(0, 10),
        period_end: String(row.period_end || "").slice(0, 10),
        payouts: 0,
        expected_net: 0,
        actual_received: 0,
        missing_actual: 0,
      });
    }
    const g = groups.get(key);
    g.payouts += 1;
    g.expected_net += Number(row.expected_net || 0);
    if (row.actual_received === null || row.actual_received === undefined) g.missing_actual += 1;
    else g.actual_received += Number(row.actual_received);
  }
  const report = [...groups.values()].map((g) => {
    const expected = Math.round(g.expected_net * 100) / 100;
    const actual = Math.round(g.actual_received * 100) / 100;
    const v = computePayoutVariance({ expectedNet: expected, actualReceived: g.missing_actual === g.payouts ? null : actual });
    const flags = [...v.flags];
    if (g.missing_actual > 0 && g.missing_actual < g.payouts && !flags.includes("PARTIAL_ACTUAL")) flags.push("PARTIAL_ACTUAL");
    const over = (v.variancePct !== null && Math.abs(v.variancePct) > threshold) ? true : flags.length > 0;
    return {
      provider: g.provider,
      period_start: g.period_start,
      period_end: g.period_end,
      payouts: g.payouts,
      expected_net: expected,
      actual_received: g.missing_actual === g.payouts ? null : actual,
      missing_actual: g.missing_actual,
      variance: v.variance,
      variance_pct: v.variancePct,
      flags,
      flagged: Boolean(over),
    };
  }).sort((a, b) => (a.provider < b.provider ? -1 : a.provider > b.provider ? 1 : a.period_start < b.period_start ? -1 : 1));
  return { rows: report, gaps: report.filter((r) => r.flagged) };
}

/**
 * Record an aggregator payout: expected commission/fees vs actual received.
 * @param {number} tenantId
 * @param {object} data
 * @returns {Promise<object>} the stored row (with variance fields)
 */
async function recordAggregatorPayoutDB(tenantId, data = {}) {
  const provider = String(data.provider || "").toLowerCase().trim();
  if (!PROVIDERS.includes(provider)) {
    throw AppError.badRequest("INVALID_PROVIDER", `INVALID_PROVIDER: unknown marketplace "${data.provider}"`);
  }
  const gross = Number(data.gross_amount ?? data.gross ?? 0);
  const commission = Number(data.expected_commission ?? data.commission ?? 0);
  const fees = Number(data.expected_fees ?? data.fees ?? 0);
  const expectedNet = data.expected_net !== undefined && data.expected_net !== null
    ? Number(data.expected_net)
    : computeExpectedNet({ gross, commission, fees });
  const actual = data.actual_received !== undefined && data.actual_received !== null ? Number(data.actual_received) : null;
  if (![gross, commission, fees, expectedNet].every(Number.isFinite) || gross < 0 || commission < 0 || fees < 0) {
    throw AppError.badRequest("INVALID_PAYOUT_AMOUNT", "Payout amounts must be finite numbers >= 0");
  }
  if (actual !== null && (!Number.isFinite(actual) || actual < 0)) {
    throw AppError.badRequest("INVALID_PAYOUT_AMOUNT", "actual_received must be >= 0");
  }
  if (!data.period_start || !data.period_end) {
    throw AppError.badRequest("PERIOD_REQUIRED", "period_start and period_end are required");
  }

  /* gross / net math: when the caller states all four figures they must
     agree (net ≈ gross − commission − fees, within rounding), otherwise
     a payout row can claim any net it likes. Charges that exceed the
     gross would imply a negative net, which is never valid. */
  const statedGross = data.gross_amount !== undefined && data.gross_amount !== null
    ? Number(data.gross_amount)
    : data.gross !== undefined && data.gross !== null ? Number(data.gross) : null;
  const statedCommission = data.expected_commission !== undefined && data.expected_commission !== null
    ? Number(data.expected_commission)
    : data.commission !== undefined && data.commission !== null ? Number(data.commission) : null;
  const statedFees = data.expected_fees !== undefined && data.expected_fees !== null
    ? Number(data.expected_fees)
    : data.fees !== undefined && data.fees !== null ? Number(data.fees) : null;
  const statedNet = data.expected_net !== undefined && data.expected_net !== null
    ? Number(data.expected_net)
    : null;
  if (statedGross !== null && [statedCommission, statedFees].every((v) => v !== null) && statedNet !== null) {
    const impliedNet = statedGross - statedCommission - statedFees;
    if (!Number.isFinite(impliedNet) || Math.abs(statedNet - impliedNet) > 0.01) {
      throw AppError.badRequest(
        "PAYOUT_INCONSISTENT",
        "expected_net must equal gross_amount - expected_commission - expected_fees"
      );
    }
  }
  if (statedGross !== null && statedGross > 0 && (commission + fees) > gross) {
    throw AppError.badRequest(
      "PAYOUT_INCONSISTENT",
      "expected_commission + expected_fees cannot exceed gross_amount"
    );
  }
  if (expectedNet < 0) {
    throw AppError.badRequest("PAYOUT_INCONSISTENT", "expected_net cannot be negative");
  }
  if (data.period_start && data.period_end && String(data.period_end).slice(0, 10) < String(data.period_start).slice(0, 10)) {
    throw AppError.badRequest("PERIOD_INVALID", "period_end must not be before period_start");
  }

  /* Cross-check the stated gross against the delivered orders for the same
     provider + period (best-effort, warn-only).
     Why not enforce (throw) yet? The recompute cannot be authoritative
     today: it depends on `invoices.total` being written for delivered
     aggregator orders (not all flows bill immediately), on `aggregator`
     being populated for every ingested order, and on `delivered_at`
     boundaries lining up with the aggregator's settlement period (timezone,
     refunds/cancellations after delivery, and aggregator-baked fees can
     legitimately move the settlement gross away from the invoice total).
     A hard fail would start blocking valid payout records. The net-math
     checks above (PAYOUT_INCONSISTENT) remain the enforced validation;
     gross enforcement is future work once ingestion reliably backfills
     invoice totals and the settlement-period semantics are agreed.
     When the data is present and disagrees, warn loudly and surface the
     result as `gross_check` on the returned row; when there are no
     delivered orders (or the lookup itself fails) skip without failing
     the write. */
  let grossCheck = null;
  try {
    const orders = await getDeliveredOrderGrossDB(
      tenantId, provider, String(data.period_start).slice(0, 10), String(data.period_end).slice(0, 10)
    );
    const recomputed = computeGrossFromDeliveryOrders(orders);
    grossCheck = {
      recomputed_gross: recomputed.gross,
      order_count: recomputed.orderCount,
      ...compareGrossToDelivered({ statedGross: gross, recomputedGross: recomputed.gross, orderCount: recomputed.orderCount }),
    };
    if (grossCheck.flags.includes("GROSS_MISMATCH")) {
      console.warn("[aggregator_payout] gross mismatch: stated", gross, "vs recomputed", recomputed.gross, {
        tenant_id: Number(tenantId), provider,
        period_start: String(data.period_start).slice(0, 10), period_end: String(data.period_end).slice(0, 10),
        order_count: recomputed.orderCount, delta: grossCheck.delta, delta_pct: grossCheck.deltaPct,
      });
    }
  } catch (error) {
    /* the recompute must never break recording the payout */
    console.warn("[aggregator_payout] gross recompute skipped:", error?.message || error);
  }

  const result = await query(
    `INSERT INTO aggregator_payouts
       (tenant_id, provider, integration_id, period_start, period_end, gross_amount,
        expected_commission, expected_fees, expected_net, actual_received, currency, status, reference)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      Number(tenantId),
      provider,
      data.integration_id ? Number(data.integration_id) : null,
      String(data.period_start).slice(0, 10),
      String(data.period_end).slice(0, 10),
      gross,
      commission,
      fees,
      expectedNet,
      actual,
      String(data.currency || "INR").toUpperCase(),
      ["expected", "received", "disputed"].includes(String(data.status || "")) ? String(data.status) : (actual !== null ? "received" : "expected"),
      data.reference ? String(data.reference).slice(0, 120) : null,
    ]
  );
  const id = Number(result.insertId);
  const row = await queryOne("SELECT * FROM aggregator_payouts WHERE id = ? AND tenant_id = ? LIMIT 1", [id, Number(tenantId)]);
  const v = computePayoutVariance({ expectedNet: Number(row?.expected_net || expectedNet), actualReceived: row?.actual_received ?? actual });
  return { ...row, id, variance: v.variance, variance_pct: v.variancePct, flags: v.flags, gross_check: grossCheck };
}

/** List stored payouts. */
async function listAggregatorPayoutsDB(tenantId, filters = {}) {
  const where = ["tenant_id = ?"];
  const params = [Number(tenantId)];
  if (filters.provider) { where.push("provider = ?"); params.push(String(filters.provider).toLowerCase()); }
  if (filters.from) { where.push("period_end >= ?"); params.push(String(filters.from).slice(0, 10)); }
  if (filters.to) { where.push("period_start <= ?"); params.push(String(filters.to).slice(0, 10)); }
  const take = Math.floor(Math.min(200, Math.max(1, Number(filters.limit || 100))));
  return query(
    `SELECT * FROM aggregator_payouts WHERE ${where.join(" AND ")} ORDER BY provider ASC, period_start ASC LIMIT ${take}`,
    params
  );
}

/**
 * Payout variance report: expected vs actual per provider per period.
 * @param {number} tenantId
 * @param {{provider?:string, from?:string, to?:string}} [filters]
 * @returns {Promise<{rows:Array, gaps:Array, totals:object}>}
 */
async function getPayoutVarianceReportDB(tenantId, filters = {}) {
  const rows = await listAggregatorPayoutsDB(tenantId, filters);
  const { rows: report, gaps } = buildVarianceReport(rows);
  const totals = report.reduce(
    (acc, r) => {
      acc.payouts += r.payouts;
      acc.expected_net = Math.round((acc.expected_net + r.expected_net) * 100) / 100;
      acc.actual_received = Math.round((acc.actual_received + (r.actual_received || 0)) * 100) / 100;
      return acc;
    },
    { payouts: 0, expected_net: 0, actual_received: 0 }
  );
  const totalsVariance = computePayoutVariance({ expectedNet: totals.expected_net, actualReceived: totals.actual_received });
  return { rows: report, gaps, totals: { ...totals, variance: totalsVariance.variance, variance_pct: totalsVariance.variancePct, flags: totalsVariance.flags, flagged_count: gaps.length } };
}

module.exports = {
  PROVIDERS,
  VARIANCE_FLAG_PCT,
  computeExpectedNet,
  computePayoutVariance,
  computeGrossFromDeliveryOrders,
  compareGrossToDelivered,
  buildVarianceReport,
  getDeliveredOrderGrossDB,
  recordAggregatorPayoutDB,
  listAggregatorPayoutsDB,
  getPayoutVarianceReportDB,
};
