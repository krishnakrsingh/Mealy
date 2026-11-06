/**
 * Cash sessions (the "drawer").
 *
 * A cash session is opened by a cashier with a starting float and closed at
 * the end of the shift. The closing screen compares, per payment method, the
 * amount the system expected with the amount actually in the drawer and
 * records the variance.
 *
 * Cash in / cash out movements explain any difference.
 */

const { AppError } = require("../utils/errors");

let _pool = null;
function pool() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

/**
 * Row lock helper. The DB pool is loaded lazily so the pure helpers of this
 * module stay importable without a database.
 */
function lockRows(conn, sql, params = []) {
  return pool().lockRows(conn, sql, params);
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

/* -------------------------------------------------------------------------- */
/* Reads                                                                       */
/* -------------------------------------------------------------------------- */

exports.listCashSessionsDB = async (tenantId, filters = {}) => {
  const { query } = pool();
  const where = ["cs.tenant_id = ?"];
  const params = [tenantId];
  if (filters.status) {
    where.push("cs.status = ?");
    params.push(filters.status);
  }
  if (filters.outlet_id !== undefined && filters.outlet_id !== null) {
    where.push("cs.outlet_id = ?");
    params.push(filters.outlet_id);
  }
  const rows = await query(
    `SELECT cs.* FROM cash_sessions cs WHERE ${where.join(" AND ")} ORDER BY cs.id DESC LIMIT 200`,
    params
  );

  const sessions = [];
  for (const row of rows) {
    const balances = await query(
      `SELECT * FROM cash_session_balances WHERE cash_session_id = ? AND tenant_id = ? ORDER BY id ASC`,
      [row.id, tenantId]
    );
    sessions.push({ ...row, balances });
  }
  return sessions;
};

exports.getCashSessionDB = async (tenantId, sessionId) => {
  const { query, queryOne } = pool();
  const row = await queryOne(
    `SELECT * FROM cash_sessions WHERE id = ? AND tenant_id = ?`,
    [sessionId, tenantId]
  );
  if (!row) throw AppError.notFound("CASH_SESSION_NOT_FOUND", "Cash session not found");
  const balances = await query(
    `SELECT * FROM cash_session_balances WHERE cash_session_id = ? AND tenant_id = ? ORDER BY id ASC`,
    [sessionId, tenantId]
  );
  const movements = await query(
    `SELECT * FROM cash_session_movements WHERE cash_session_id = ? AND tenant_id = ? ORDER BY id ASC`,
    [sessionId, tenantId]
  );
  return { ...row, balances, movements };
};

exports.getOpenCashSessionDB = async (tenantId, username = null) => {
  const { query, queryOne } = pool();
  const params = [tenantId];
  let filter = "";
  if (username) {
    filter = " AND username = ?";
    params.push(username);
  }
  const row = await queryOne(
    `SELECT * FROM cash_sessions WHERE tenant_id = ? AND status = 'open'${filter} ORDER BY id DESC LIMIT 1`,
    params
  );
  if (!row) return null;
  const balances = await query(
    `SELECT * FROM cash_session_balances WHERE cash_session_id = ? AND tenant_id = ? ORDER BY id ASC`,
    [row.id, tenantId]
  );
  return { ...row, balances };
};

/* -------------------------------------------------------------------------- */
/* Open / close                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Open a cash session.
 */
exports.openCashSessionDB = async (tenantId, payload = {}) => {
  const { withTransaction } = pool();
  const {
    outlet_id = null,
    shift_id = null,
    opening_float = 0,
    balances = [],
    username = null,
    notes = null,
  } = payload;

  /* Carry-forward (3.10, B11): with no explicit float the session prefills
     from the recorded previous-day balance. Best effort. */
  let effectiveOpeningFloat = opening_float;
  let businessDate = null;
  try {
    if (!effectiveOpeningFloat) {
      const businessDay = require("./business_day.service");
      businessDate = (await businessDay.getBusinessDate(tenantId, outlet_id, new Date())).business_date;
      const closingCycle = require("./closing_cycle.service");
      const config = await closingCycle.getConfigDB(tenantId, outlet_id);
      if (!config || Number(config.carry_forward_enabled) === 1) {
        const carryForward = require("./carry_forward.service");
        const balance = await carryForward.getOpeningBalanceDB(tenantId, outlet_id, businessDate);
        if (balance && Number(balance.opening_float) > 0 && Number(balance.applied) !== 1) {
          effectiveOpeningFloat = Number(balance.opening_float);
        }
      }
    }
  } catch (e) {
    /* prefill is best effort */
  }

  const result = await withTransaction(async (conn) => {
    const open = await lockRows(
        conn,
        `SELECT id FROM cash_sessions WHERE tenant_id = ? AND status = 'open' AND (username = ? OR ? IS NULL) LIMIT 1`,
        [tenantId, username, username]
      );
    if (open.length) {
      throw AppError.conflict(
        "CASH_SESSION_ALREADY_OPEN",
        "A cash session is already open for this user"
      );
    }

    const [ins] = await conn.query(
      `INSERT INTO cash_sessions
         (tenant_id, outlet_id, shift_id, username, opened_at, opening_float, status, notes)
       VALUES (?, ?, ?, ?, NOW(), ?, 'open', ?)`,
      [tenantId, outlet_id, shift_id, username, effectiveOpeningFloat, notes]
    );
    const sessionId = ins.insertId;

    /* mark the carry-forward balance as consumed by this session (3.10) */
    if (businessDate && effectiveOpeningFloat !== opening_float) {
      try {
        await conn.query(
          `UPDATE carry_forward_balances
              SET applied = 1, applied_session_id = ?
            WHERE tenant_id = ? AND business_date = ? AND applied = 0
              AND (outlet_id = ? OR (outlet_id IS NULL AND ? IS NULL))`,
          [sessionId, tenantId, businessDate, outlet_id, outlet_id]
        );
      } catch (e) {
        /* best effort */
      }
    }

    const rows = [];
    for (const balance of balances || []) {
      const amount = Number(balance.opening_amount || balance.amount || 0);
      const [balIns] = await conn.query(
        `INSERT INTO cash_session_balances
           (cash_session_id, payment_method_id, method_title, opening_amount, expected_amount, tenant_id)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          sessionId,
          balance.payment_method_id ?? null,
          balance.method_title ?? null,
          amount,
          amount,
          tenantId,
        ]
      );
      rows.push(balIns.insertId);
    }

    const [sessionRows] = await conn.query(`SELECT * FROM cash_sessions WHERE id = ? AND tenant_id = ?`, [
      sessionId,
      tenantId,
    ]);

    return { session: sessionRows[0] };
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.CREATE,
        entity: "cash_session",
        entity_id: result.session.id,
        summary: `Cash session #${result.session.id} opened`,
        after: { opening_float: result.session.opening_float },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  events().emit("cash_session.opened", {
    tenant_id: tenantId,
    session_id: result.session.id,
    username,
  });

  return result.session;
};

/**
 * Close a cash session. Computes the expected amount per payment method and
 * records the variance against what was actually counted.
 */
exports.closeCashSessionDB = async (tenantId, sessionId, payload = {}) => {
  const { withTransaction } = pool();
  const { actual_amount = null, balances = [], variance_reason = null, username = null } = payload;

  const result = await withTransaction(async (conn) => {
    const rows = await lockRows(
        conn,
        `SELECT * FROM cash_sessions WHERE id = ? AND tenant_id = ?`,
        [sessionId, tenantId]
      );
    const session = rows[0];
    if (!session) throw AppError.notFound("CASH_SESSION_NOT_FOUND", "Cash session not found");
    if (session.status !== "open") {
      throw AppError.conflict("CASH_SESSION_CLOSED", "This cash session is already closed");
    }

    /* expected amounts from the payments recorded during the session */
    const [expectedRows] = await conn.query(
      `SELECT method_type, COALESCE(SUM(amount), 0) AS total
         FROM payments
        WHERE tenant_id = ? AND cash_session_id = ? AND status IN ('captured','settled')
        GROUP BY method_type`,
      [tenantId, sessionId]
    );
    const expectedByMethod = new Map(expectedRows.map((r) => [r.method_type, Number(r.total)]));

    /* cash in / out */
    const [movementRows] = await conn.query(
      `SELECT movement_type, COALESCE(SUM(amount), 0) AS total
         FROM cash_session_movements WHERE cash_session_id = ? AND tenant_id = ? GROUP BY movement_type`,
      [sessionId, tenantId]
    );
    const cashIn = Number(
      (movementRows.find((m) => m.movement_type === "in") || {}).total || 0
    );
    const cashOut = Number(
      (movementRows.find((m) => m.movement_type === "out") || {}).total || 0
    );

    const openingFloat = Number(session.opening_float || 0);
    const cashExpected = openingFloat + cashIn - cashOut + (expectedByMethod.get("cash") || 0);
    const totalExpected =
      openingFloat + cashIn - cashOut +
      [...expectedByMethod.entries()].reduce((acc, [, value]) => acc + value, 0);

    /* per method balances */
    const balanceRows = await lockRows(
        conn,
        `SELECT * FROM cash_session_balances WHERE cash_session_id = ? AND tenant_id = ?`,
        [sessionId, tenantId]
      );

    for (const balance of balanceRows) {
      const methodType = balance.method_title
        ? null
        : null;
      void methodType;
      const expected =
        balance.payment_method_id === null
          ? cashExpected
          : openingFloat + cashIn - cashOut;
      void expected;
    }

    const provided = new Map();
    for (const balance of balances || []) {
      provided.set(String(balance.payment_method_id), Number(balance.actual_amount || 0));
    }

    for (const balance of balanceRows) {
      const expected = Number(balance.expected_amount || 0);
      const actual = provided.has(String(balance.payment_method_id))
        ? provided.get(String(balance.payment_method_id))
        : null;
      await conn.query(
        `UPDATE cash_session_balances SET expected_amount = ?, actual_amount = ?, variance_amount = ? WHERE id = ? AND tenant_id = ?`,
        [
          expected,
          actual,
          actual === null ? null : Math.round((actual - expected) * 100) / 100,
          balance.id,
          tenantId,
        ]
      );
    }

    const finalActual =
      actual_amount === null || actual_amount === undefined
        ? null
        : Number(actual_amount);
    const variance =
      finalActual === null ? null : Math.round((finalActual - totalExpected) * 100) / 100;

    const recap = {
      opening_float: openingFloat,
      cash_in: cashIn,
      cash_out: cashOut,
      expected_by_method: Object.fromEntries(expectedByMethod),
      total_expected: Math.round(totalExpected * 100) / 100,
      total_actual: finalActual,
      variance: variance,
    };

    await conn.query(
      `UPDATE cash_sessions
          SET closed_at = NOW(), expected_amount = ?, actual_amount = ?, variance_amount = ?,
              variance_reason = ?, status = 'closed', recap = ?, closed_by = ?
        WHERE id = ? AND tenant_id = ?`,
      [
        Math.round(totalExpected * 100) / 100,
        finalActual,
        variance,
        variance_reason,
        JSON.stringify(recap),
        username,
        sessionId,
        tenantId,
      ]
    );

    const [updated] = await conn.query(`SELECT * FROM cash_sessions WHERE id = ? AND tenant_id = ?`, [
      sessionId,
      tenantId,
    ]);

    return { session: updated, recap };
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.UPDATE,
        entity: "cash_session",
        entity_id: sessionId,
        summary: `Cash session #${sessionId} closed`,
        after: result.recap,
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  events().emit("cash_session.closed", {
    tenant_id: tenantId,
    session_id: sessionId,
    variance: result.recap.variance,
  });

  return result;
};

/**
 * Record a cash in / cash out movement.
 */
exports.addCashMovementDB = async (tenantId, sessionId, payload = {}) => {
  const { withTransaction } = pool();
  const { movement_type = "in", amount = 0, reason = null, username = null } = payload;

  const amountValue = Number(amount) || 0;
  if (amountValue <= 0) {
    throw AppError.badRequest("VALIDATION_ERROR", "The movement amount must be greater than zero");
  }
  if (!["in", "out"].includes(movement_type)) {
    throw AppError.badRequest("VALIDATION_ERROR", "movement_type must be 'in' or 'out'");
  }

  const movement = await withTransaction(async (conn) => {
    const rows = await lockRows(
        conn,
        `SELECT * FROM cash_sessions WHERE id = ? AND tenant_id = ?`,
        [sessionId, tenantId]
      );
    const session = rows[0];
    if (!session) throw AppError.notFound("CASH_SESSION_NOT_FOUND", "Cash session not found");
    if (session.status !== "open") {
      throw AppError.conflict("CASH_SESSION_CLOSED", "This cash session is already closed");
    }

    const [ins] = await conn.query(
      `INSERT INTO cash_session_movements
         (cash_session_id, tenant_id, movement_type, amount, reason, created_by)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [sessionId, tenantId, movement_type, amountValue, reason, username]
    );
    const [movementRows] = await conn.query(
      `SELECT * FROM cash_session_movements WHERE id = ? AND tenant_id = ?`,
      [ins.insertId, tenantId]
    );
    return movementRows[0];
  });

  try {
    await audit().record(
      {
        action:
          movement_type === "in" ? audit().ACTIONS.CASH_IN : audit().ACTIONS.CASH_OUT,
        entity: "cash_session",
        entity_id: sessionId,
        summary: `Cash ${movement_type}: ${amountValue}`,
        after: { amount: amountValue, reason },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  events().emit(`cash_session.cash_${movement_type}`, {
    tenant_id: tenantId,
    session_id: sessionId,
    amount: amountValue,
  });

  return movement;
};
