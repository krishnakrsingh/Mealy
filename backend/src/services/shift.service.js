/**
 * Shifts.
 *
 * A shift is the working window of a staff member. It carries the opening
 * float, the expected cash at closing (derived from the payments made during
 * the shift), the counted cash and the variance (with a reason).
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

exports.listShiftsDB = async (tenantId, filters = {}) => {
  const { query } = pool();
  const where = ["s.tenant_id = ?"];
  const params = [tenantId];
  if (filters.status) {
    where.push("s.status = ?");
    params.push(filters.status);
  }
  if (filters.username) {
    where.push("s.username = ?");
    params.push(filters.username);
  }
  if (filters.outlet_id !== undefined && filters.outlet_id !== null) {
    where.push("s.outlet_id = ?");
    params.push(filters.outlet_id);
  }
  return query(
    `SELECT s.* FROM shifts s WHERE ${where.join(" AND ")} ORDER BY s.id DESC LIMIT 200`,
    params
  );
};

exports.getShiftDB = async (tenantId, shiftId) => {
  const { queryOne } = pool();
  const row = await queryOne(`SELECT * FROM shifts WHERE id = ? AND tenant_id = ?`, [
    shiftId,
    tenantId,
  ]);
  if (!row) throw AppError.notFound("SHIFT_NOT_FOUND", "Shift not found");
  return row;
};

exports.getOpenShiftDB = async (tenantId, username) => {
  const { queryOne } = pool();
  return queryOne(
    `SELECT * FROM shifts WHERE tenant_id = ? AND username = ? AND status = 'open' ORDER BY id DESC LIMIT 1`,
    [tenantId, username]
  );
};

/**
 * Open a shift.
 */
exports.openShiftDB = async (tenantId, payload = {}) => {
  const { withTransaction } = pool();
  const {
    outlet_id = null,
    opening_float = 0,
    shift_date = null,
    notes = null,
    username = null,
  } = payload;

  if (!username) throw AppError.badRequest("VALIDATION_ERROR", "username is required");

  const result = await withTransaction(async (conn) => {
    const open = await lockRows(
        conn,
        `SELECT id FROM shifts WHERE tenant_id = ? AND username = ? AND status = 'open' LIMIT 1`,
        [tenantId, username]
      );
    if (open.length) {
      throw AppError.conflict("SHIFT_ALREADY_OPEN", "A shift is already open for this user");
    }

    const [ins] = await conn.query(
      `INSERT INTO shifts
         (tenant_id, outlet_id, username, shift_date, started_at, opening_float, status, notes)
       VALUES (?, ?, ?, COALESCE(?, CURDATE()), NOW(), ?, 'open', ?)`,
      [tenantId, outlet_id, username, shift_date, opening_float, notes]
    );

    const [rows] = await conn.query(`SELECT * FROM shifts WHERE id = ? AND tenant_id = ?`, [
      ins.insertId,
      tenantId,
    ]);
    return rows[0];
  });

  events().emit("shift.opened", { tenant_id: tenantId, shift_id: result.id, username });
  return result;
};

/**
 * Close a shift.
 *
 * The expected cash = opening float + the cash payments made during the
 * shift. The variance = counted cash - expected cash.
 */
exports.closeShiftDB = async (tenantId, shiftId, payload = {}) => {
  const { withTransaction } = pool();
  const { actual_cash = null, variance_reason = null, notes = null, username = null } = payload;

  const result = await withTransaction(async (conn) => {
    const rows = await lockRows(
        conn,
        `SELECT * FROM shifts WHERE id = ? AND tenant_id = ?`,
        [shiftId, tenantId]
      );
    const shift = rows[0];
    if (!shift) throw AppError.notFound("SHIFT_NOT_FOUND", "Shift not found");
    if (shift.status !== "open") {
      throw AppError.conflict("SHIFT_CLOSED", "This shift is already closed");
    }

    const [paymentRows] = await conn.query(
      `SELECT COALESCE(SUM(amount), 0) AS cash_total
         FROM payments
        WHERE tenant_id = ? AND created_by = ? AND method_type = 'cash'
          AND status IN ('captured','settled')
          AND created_at >= ?`,
      [tenantId, shift.username, shift.started_at]
    );
    const cashTotal = Number(paymentRows[0]?.cash_total || 0);
    const openingFloat = Number(shift.opening_float || 0);
    const expected = Math.round((openingFloat + cashTotal) * 100) / 100;

    const counted = actual_cash === null || actual_cash === undefined ? null : Number(actual_cash);
    const variance = counted === null ? null : Math.round((counted - expected) * 100) / 100;

    const endedAt = new Date();
    const startedAt = new Date(shift.started_at);
    const overtimeMinutes = Math.max(
      0,
      Math.round((endedAt.getTime() - startedAt.getTime()) / 60000) - (shift.notes ? 0 : 0)
    );

    await conn.query(
      `UPDATE shifts
          SET ended_at = NOW(), expected_cash = ?, actual_cash = ?, variance_amount = ?,
              variance_reason = ?, status = 'closed', notes = COALESCE(?, notes), closed_by = ?
        WHERE id = ? AND tenant_id = ?`,
      [expected, counted, variance, variance_reason, notes, username, shiftId, tenantId]
    );

    const [updated] = await conn.query(`SELECT * FROM shifts WHERE id = ? AND tenant_id = ?`, [
      shiftId,
      tenantId,
    ]);

    return { shift: updated, overtime_minutes: overtimeMinutes, expected_cash: expected };
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.UPDATE,
        entity: "shift",
        entity_id: shiftId,
        summary: `Shift #${shiftId} closed`,
        after: {
          expected_cash: result.expected_cash,
          actual_cash: result.shift.actual_cash,
          variance: result.shift.variance_amount,
        },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  events().emit("shift.closed", {
    tenant_id: tenantId,
    shift_id: shiftId,
    variance: result.shift.variance_amount,
  });

  return result;
};
