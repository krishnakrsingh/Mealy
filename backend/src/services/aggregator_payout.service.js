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
  return { ...row, id, variance: v.variance, variance_pct: v.variancePct, flags: v.flags };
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
  buildVarianceReport,
  recordAggregatorPayoutDB,
  listAggregatorPayoutsDB,
  getPayoutVarianceReportDB,
};
