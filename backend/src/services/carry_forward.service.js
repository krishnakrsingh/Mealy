/**
 * Previous-day balance carry-forward (feature 3.10).
 *
 * The closing summary carries an opening balance: yesterday's variance and
 * cash drawer balance flow into today's opening float. Per-tenant switch
 * (`closing_cycle_config.carry_forward_enabled`). The cash-session open
 * prefills from it.
 */

const { AppError } = require("../utils/errors");

let _pool = null;
function pool() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

let _events = null;
function events() {
  if (!_events) _events = require("./events.service");
  return _events;
}

/* ========================================================================== */
/* Pure helpers                                                               */
/* ========================================================================== */

/**
 * Compute the carry-forward of a business day from the previous closed cash
 * session (or day summary).
 *
 * The opening float of today = the counted cash balance of yesterday
 * (expected + variance). When nothing is available the day starts at zero
 * (or at the explicit `fallbackFloat`).
 *
 * @param {object} input
 * @param {object|null} [input.priorSession]  closed cash_sessions row
 * @param {number|null} [input.priorVariance] yesterday's variance (major)
 * @param {boolean} [input.enabled]           tenant switch
 * @param {number} [input.fallbackFloat]      major units
 * @returns {{ opening_float: number, prior_variance: number, prior_cash_balance: number }}
 */
function computeCarryForward(input = {}) {
  const { priorSession = null, priorVariance = null, enabled = true, fallbackFloat = 0 } = input;
  const round = (n) => Math.round((Number(n) || 0) * 100) / 100;
  if (!enabled) {
    return { opening_float: round(fallbackFloat), prior_variance: 0, prior_cash_balance: 0 };
  }
  const expected = Number(priorSession?.expected_amount ?? 0);
  const actual = priorSession?.actual_amount === null || priorSession?.actual_amount === undefined
    ? null
    : Number(priorSession.actual_amount);
  const variance = priorVariance !== null && priorVariance !== undefined
    ? Number(priorVariance)
    : actual === null
      ? 0
      : actual - expected;
  const priorCashBalance = actual === null ? round(expected) : round(actual);
  /* today starts with what was actually in the drawer */
  const openingFloat = round(priorCashBalance);
  return {
    opening_float: openingFloat,
    prior_variance: round(variance),
    prior_cash_balance: priorCashBalance,
  };
}

/* ========================================================================== */
/* DB                                                                         */
/* ========================================================================== */

/**
 * Record the day balance of a business date so the NEXT day can prefill from
 * it. Called after a cash session (or the whole business day) closes.
 */
exports.recordDayBalanceDB = async (tenantId, payload = {}) => {
  const { withTransaction } = pool();
  const {
    outlet_id = null,
    business_date = null,
    prior_session = null,
    prior_session_id = null,
    prior_variance = null,
    enabled = true,
  } = payload;

  if (!business_date) throw AppError.badRequest("VALIDATION_ERROR", "business_date is required");

  const computed = computeCarryForward({
    priorSession: prior_session,
    priorVariance: prior_variance,
    enabled,
  });

  await withTransaction(async (conn) => {
    await conn.query(
      `INSERT INTO carry_forward_balances
         (tenant_id, outlet_id, business_date, opening_float, prior_variance,
          prior_cash_balance, prior_session_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         opening_float = VALUES(opening_float), prior_variance = VALUES(prior_variance),
         prior_cash_balance = VALUES(prior_cash_balance), prior_session_id = VALUES(prior_session_id),
         applied = 0, applied_session_id = NULL`,
      [
        tenantId,
        outlet_id,
        business_date,
        computed.opening_float,
        computed.prior_variance,
        computed.prior_cash_balance,
        prior_session_id,
      ]
    );
  });

  events().emit("carry_forward.recorded", {
    tenant_id: tenantId,
    business_date,
    opening_float: computed.opening_float,
  });

  return computed;
};

/**
 * The opening balance of a business date (the row recorded for it), or the
 * most recent earlier row when the day itself has none.
 */
exports.getOpeningBalanceDB = async (tenantId, outletId = null, businessDate) => {
  const { queryOne } = pool();
  if (businessDate) {
    const exact = await queryOne(
      `SELECT * FROM carry_forward_balances
        WHERE tenant_id = ? AND business_date = ? AND (outlet_id = ? OR (outlet_id IS NULL AND ? IS NULL))
        LIMIT 1`,
      [tenantId, businessDate, outletId, outletId]
    );
    if (exact) return exact;
  }
  return queryOne(
    `SELECT * FROM carry_forward_balances
      WHERE tenant_id = ? AND (outlet_id = ? OR (outlet_id IS NULL AND ? IS NULL)) AND business_date <= ?
      ORDER BY business_date DESC LIMIT 1`,
    [tenantId, outletId, outletId, businessDate || new Date().toISOString().slice(0, 10)]
  );
};

/**
 * Mark the carry-forward of a business date as applied to a cash session.
 */
exports.markAppliedDB = async (tenantId, businessDate, sessionId, outletId = null) => {
  const { query } = pool();
  await query(
    `UPDATE carry_forward_balances
        SET applied = 1, applied_session_id = ?
      WHERE tenant_id = ? AND business_date = ? AND (outlet_id = ? OR (outlet_id IS NULL AND ? IS NULL))`,
    [sessionId, tenantId, businessDate, outletId, outletId]
  );
};

exports.computeCarryForward = computeCarryForward;

/* ========================================================================== */
/* Event subscribers                                                          */
/* ========================================================================== */

/**
 * When a cash session closes, the drawer balance flows into the NEXT business
 * date's opening float. Subscribed (not imported) so the A3 day path stays
 * untouched. Best effort: a recording failure never fails the close.
 */
function registerEventSubscribers() {
  try {
    const eventsSvc = require("./events.service");
    eventsSvc.on("cash_session.closed", async (payload = {}) => {
      if (!payload?.tenant_id || !payload?.session_id) return;
      try {
        const session = await pool().queryOne(
          `SELECT id, outlet_id, expected_amount, actual_amount, variance_amount, closed_at
             FROM cash_sessions WHERE id = ? AND tenant_id = ?`,
          [payload.session_id, payload.tenant_id]
        );
        if (!session) return;
        const businessDay = require("./business_day.service");
        const resolved = await businessDay.getBusinessDate(
          payload.tenant_id,
          session.outlet_id,
          session.closed_at ? new Date(session.closed_at) : new Date()
        );
        const nextDate = new Date(`${resolved.business_date}T00:00:00`);
        nextDate.setDate(nextDate.getDate() + 1);
        const pad = (n) => String(n).padStart(2, "0");
        const nextBusinessDate = `${nextDate.getFullYear()}-${pad(nextDate.getMonth() + 1)}-${pad(nextDate.getDate())}`;
        await exports.recordDayBalanceDB(payload.tenant_id, {
          outlet_id: session.outlet_id,
          business_date: nextBusinessDate,
          prior_session: session,
          prior_session_id: session.id,
          prior_variance: session.variance_amount,
        });
      } catch (error) {
        /* carry-forward is best effort */
      }
    }, { name: "carry-forward-record", priority: 150 });
  } catch (error) {
    /* event bus unavailable in some test contexts */
  }
}

registerEventSubscribers();
