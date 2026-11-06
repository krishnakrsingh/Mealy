/**
 * Leave management.
 *
 * A leave request is a range of dates. When it is approved the days are booked
 * against the leave balance, a ledger entry is written and the attendance of
 * those days is marked as `leave` so the payroll does not pay for them twice.
 */

const { AppError } = require("../utils/errors");

let _pool = null;
function db() {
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

const LEAVE_STATUSES = Object.freeze(["pending", "approved", "rejected", "cancelled"]);

const LEDGER_ENTRY_TYPES = Object.freeze([
  "accrual",
  "carry_forward",
  "usage",
  "reversal",
  "adjustment",
]);

/* ========================================================================== */
/* Pure helpers                                                                */
/* ========================================================================== */

/**
 * Parse a `YYYY-MM-DD` date into a local Date at midnight.
 * @param {string} value
 * @returns {Date|null}
 */
function parseDate(value) {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value).trim());
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 0, 0, 0, 0);
}

/**
 * `YYYY-MM-DD` of a local Date.
 * @param {Date} date
 * @returns {string}
 */
function formatDate(date) {
  if (!date) return null;
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * Every date of a range, inclusive.
 * @param {string} from `YYYY-MM-DD`
 * @param {string} to `YYYY-MM-DD`
 * @returns {string[]}
 */
function dateRange(from, to) {
  const start = parseDate(from);
  const end = parseDate(to);
  if (!start || !end) return [];
  const out = [];
  const cursor = new Date(start.getTime());
  while (cursor.getTime() <= end.getTime()) {
    out.push(formatDate(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return out;
}

/**
 * Count the working days of a leave request.
 *
 * Sundays are weekly off by default and public holidays are not charged.
 * A request that covers a single half day counts as 0.5.
 *
 * @param {string} from `YYYY-MM-DD`
 * @param {string} to `YYYY-MM-DD`
 * @param {object} [options]
 * @param {number[]} [options.weeklyOffDays] weekday numbers that are off (0 = Sunday)
 * @param {string[]} [options.holidays] dates that are not charged
 * @param {boolean} [options.halfDay] the request covers half a day
 * @returns {number}
 */
function countLeaveDays(from, to, options = {}) {
  const { weeklyOffDays = [0], holidays = [], halfDay = false } = options;

  if (halfDay && from === to) return 0.5;

  const days = dateRange(from, to);
  if (!days.length) return 0;

  const holidaySet = new Set(holidays);
  let count = 0;
  for (const day of days) {
    const parsed = parseDate(day);
    if (!parsed) continue;
    if (weeklyOffDays.includes(parsed.getDay())) continue;
    if (holidaySet.has(day)) continue;
    count += 1;
  }
  return count;
}

/**
 * The balance of a leave type for one employee and year.
 *
 * @param {object} balance { entitled, used, carried_forward }
 * @returns {{entitled:number, used:number, carried_forward:number, available:number}}
 */
function computeLeaveBalance(balance = {}) {
  const entitled = Number(balance.entitled || 0);
  const used = Number(balance.used || 0);
  const carriedForward = Number(balance.carried_forward || 0);
  return {
    entitled,
    used,
    carried_forward: carriedForward,
    available: Math.round((entitled + carriedForward - used) * 100) / 100,
  };
}

/**
 * The dates of a leave request that should be marked as leave.
 *
 * @param {string} from
 * @param {string} to
 * @param {object} [options] { weeklyOffDays, holidays }
 * @returns {string[]}
 */
function leaveDates(from, to, options = {}) {
  const { weeklyOffDays = [0], holidays = [] } = options;
  const holidaySet = new Set(holidays);
  return dateRange(from, to).filter((day) => {
    const parsed = parseDate(day);
    if (!parsed) return false;
    if (weeklyOffDays.includes(parsed.getDay())) return false;
    if (holidaySet.has(day)) return false;
    return true;
  });
}

/* ========================================================================== */
/* Leave types                                                                 */
/* ========================================================================== */

/**
 * List the leave types of a tenant.
 * @param {number} tenantId
 * @param {object} [filters] { includeInactive }
 */
async function listLeaveTypes(tenantId, filters = {}) {
  const { query } = db();
  const where = ["lt.tenant_id = ?"];
  const params = [tenantId];
  if (!filters.includeInactive) where.push("lt.is_active = 1");

  const rows = await query(
    `SELECT lt.*, (SELECT COUNT(*) FROM leave_requests lr WHERE lr.leave_type_id = lt.id AND lr.tenant_id = lt.tenant_id) AS request_count
       FROM leave_types lt
      WHERE ${where.join(" AND ")}
      ORDER BY lt.name ASC`,
    params
  );
  return rows.map((row) => ({
    ...row,
    is_paid: !!row.is_paid,
    carry_forward: !!row.carry_forward,
    is_active: !!row.is_active,
  }));
}

/**
 * One leave type of a tenant.
 * @param {number} tenantId
 * @param {number} leaveTypeId
 */
async function getLeaveType(tenantId, leaveTypeId) {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT * FROM leave_types WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [leaveTypeId, tenantId]
  );
  if (!row) throw AppError.notFound("LEAVE_TYPE_NOT_FOUND", "Leave type not found");
  return {
    ...row,
    is_paid: !!row.is_paid,
    carry_forward: !!row.carry_forward,
    is_active: !!row.is_active,
  };
}

/**
 * Create a leave type.
 * @param {number} tenantId
 * @param {object} payload
 */
async function createLeaveType(tenantId, payload = {}) {
  const { withTransaction } = db();
  const name = String(payload.name || "").trim();
  if (!name) throw AppError.badRequest("NAME_REQUIRED", "The leave type name is required");

  const id = await withTransaction(async (conn) => {
    const [insert] = await conn.query(
      `INSERT INTO leave_types
         (tenant_id, name, is_paid, annual_quota, max_consecutive_days, carry_forward, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        name,
        payload.is_paid === false ? 0 : 1,
        Number(payload.annual_quota || 0),
        payload.max_consecutive_days ? Number(payload.max_consecutive_days) : null,
        payload.carry_forward ? 1 : 0,
        payload.is_active === false ? 0 : 1,
      ]
    );
    return insert.insertId;
  });

  await auditSafe(
    { action: audit().ACTIONS.CREATE, entity: "leave_type", entity_id: id, summary: `Leave type ${name} created` },
    { tenant_id: tenantId, username: payload.username }
  );
  return getLeaveType(tenantId, id);
}

/**
 * Update a leave type.
 * @param {number} tenantId
 * @param {number} leaveTypeId
 * @param {object} payload
 */
async function updateLeaveType(tenantId, leaveTypeId, payload = {}) {
  const { queryOne } = db();
  const existing = await queryOne(
    `SELECT id FROM leave_types WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [leaveTypeId, tenantId]
  );
  if (!existing) throw AppError.notFound("LEAVE_TYPE_NOT_FOUND", "Leave type not found");

  const fields = {};
  if (payload.name !== undefined) {
    const name = String(payload.name || "").trim();
    if (!name) throw AppError.badRequest("NAME_REQUIRED", "The leave type name is required");
    fields.name = name;
  }
  if (payload.is_paid !== undefined) fields.is_paid = payload.is_paid ? 1 : 0;
  if (payload.annual_quota !== undefined) fields.annual_quota = Number(payload.annual_quota || 0);
  if (payload.max_consecutive_days !== undefined) {
    fields.max_consecutive_days = payload.max_consecutive_days ? Number(payload.max_consecutive_days) : null;
  }
  if (payload.carry_forward !== undefined) fields.carry_forward = payload.carry_forward ? 1 : 0;
  if (payload.is_active !== undefined) fields.is_active = payload.is_active ? 1 : 0;

  if (Object.keys(fields).length) {
    const setSql = Object.keys(fields).map((c) => `${c} = ?`).join(", ");
    await db().query(`UPDATE leave_types SET ${setSql} WHERE id = ? AND tenant_id = ?`, [
      ...Object.values(fields),
      leaveTypeId,
      tenantId,
    ]);
    await auditSafe(
      { action: audit().ACTIONS.UPDATE, entity: "leave_type", entity_id: leaveTypeId, summary: "Leave type updated", after: fields },
      { tenant_id: tenantId, username: payload.username }
    );
  }

  return getLeaveType(tenantId, leaveTypeId);
}

/**
 * Delete a leave type.
 * @param {number} tenantId
 * @param {number} leaveTypeId
 */
async function deleteLeaveType(tenantId, leaveTypeId) {
  const { queryOne, withTransaction } = db();
  const existing = await queryOne(
    `SELECT id FROM leave_types WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [leaveTypeId, tenantId]
  );
  if (!existing) throw AppError.notFound("LEAVE_TYPE_NOT_FOUND", "Leave type not found");

  const usage = await queryOne(
    `SELECT COUNT(*) AS total FROM leave_requests WHERE tenant_id = ? AND leave_type_id = ?`,
    [tenantId, leaveTypeId]
  );
  if (Number(usage?.total || 0) > 0) {
    await db().query(`UPDATE leave_types SET is_active = 0 WHERE id = ? AND tenant_id = ?`, [
      leaveTypeId,
      tenantId,
    ]);
    return { id: leaveTypeId, deleted: false, deactivated: true };
  }

  await withTransaction(async (conn) => {
    await conn.query(`DELETE FROM leave_types WHERE id = ? AND tenant_id = ?`, [leaveTypeId, tenantId]);
  });

  await auditSafe(
    { action: audit().ACTIONS.DELETE, entity: "leave_type", entity_id: leaveTypeId, summary: "Leave type deleted" },
    { tenant_id: tenantId }
  );
  return { id: leaveTypeId, deleted: true };
}

/* ========================================================================== */
/* Leave requests                                                              */
/* ========================================================================== */

/**
 * List the leave requests of a tenant.
 * @param {number} tenantId
 * @param {object} filters { status, employee_id, from, to, page, perPage }
 */
async function listLeaveRequests(tenantId, filters = {}) {
  const { query } = db();
  const page = Math.max(1, Number(filters.page) || 1);
  const perPage = Math.min(200, Math.max(1, Number(filters.perPage) || 50));

  const where = ["lr.tenant_id = ?"];
  const params = [tenantId];

  if (filters.status) {
    where.push("lr.status = ?");
    params.push(filters.status);
  }
  if (filters.employee_id) {
    where.push("lr.employee_id = ?");
    params.push(filters.employee_id);
  }
  if (filters.from) {
    where.push("lr.to_date >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    where.push("lr.from_date <= ?");
    params.push(filters.to);
  }

  const rows = await query(
    `SELECT lr.*, e.full_name AS employee_name, e.employee_code, lt.name AS leave_type_name,
            lt.is_paid
       FROM leave_requests lr
       JOIN employees e ON e.id = lr.employee_id AND e.tenant_id = lr.tenant_id
       JOIN leave_types lt ON lt.id = lr.leave_type_id AND lt.tenant_id = lr.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY lr.id DESC
      LIMIT ? OFFSET ?`,
    [...params, perPage, (page - 1) * perPage]
  );

  const countRows = await query(
    `SELECT COUNT(*) AS total FROM leave_requests lr WHERE ${where.join(" AND ")}`,
    params
  );

  return {
    rows: rows.map((row) => ({ ...row, days: Number(row.days || 0) })),
    pagination: {
      page,
      perPage,
      total: Number(countRows[0]?.total || 0),
      pages: Math.ceil(Number(countRows[0]?.total || 0) / perPage),
    },
  };
}

/**
 * One leave request of a tenant.
 * @param {number} tenantId
 * @param {number} requestId
 */
async function getLeaveRequest(tenantId, requestId) {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT lr.*, e.full_name AS employee_name, e.employee_code, lt.name AS leave_type_name,
            lt.is_paid, lt.annual_quota
       FROM leave_requests lr
       JOIN employees e ON e.id = lr.employee_id AND e.tenant_id = lr.tenant_id
       JOIN leave_types lt ON lt.id = lr.leave_type_id AND lt.tenant_id = lr.tenant_id
      WHERE lr.id = ? AND lr.tenant_id = ?
      LIMIT 1`,
    [requestId, tenantId]
  );
  if (!row) throw AppError.notFound("LEAVE_REQUEST_NOT_FOUND", "Leave request not found");
  return { ...row, days: Number(row.days || 0) };
}

/**
 * Create a leave request.
 * @param {number} tenantId
 * @param {object} payload { employee_id, leave_type_id, from_date, to_date, reason, half_day }
 * @param {object} ctx
 */
async function createLeaveRequest(tenantId, payload = {}, ctx = {}) {
  const { withTransaction, queryOne } = db();
  const employeeId = Number(payload.employee_id);
  if (!Number.isInteger(employeeId) || employeeId <= 0) {
    throw AppError.badRequest("INVALID_EMPLOYEE", "A valid employee_id is required");
  }

  const employee = await queryOne(
    `SELECT id FROM employees WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [employeeId, tenantId]
  );
  if (!employee) throw AppError.notFound("EMPLOYEE_NOT_FOUND", "Employee not found");

  const leaveType = await getLeaveType(tenantId, payload.leave_type_id);
  if (!leaveType.is_active) {
    throw AppError.badRequest("LEAVE_TYPE_INACTIVE", "This leave type is not active");
  }

  const from = String(payload.from_date || "").trim();
  const to = String(payload.to_date || from).trim();
  if (!parseDate(from) || !parseDate(to)) {
    throw AppError.badRequest("INVALID_DATE", "from_date and to_date must be ISO dates");
  }
  if (parseDate(to) < parseDate(from)) {
    throw AppError.badRequest("INVALID_DATE_RANGE", "to_date cannot be before from_date");
  }

  const days = countLeaveDays(from, to, { halfDay: !!payload.half_day });
  if (days <= 0) {
    throw AppError.badRequest(
      "NO_WORKING_DAYS",
      "The selected range does not contain any working day"
    );
  }

  const requestId = await withTransaction(async (conn) => {
    const [insert] = await conn.query(
      `INSERT INTO leave_requests
         (tenant_id, employee_id, leave_type_id, from_date, to_date, days, reason, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')`,
      [tenantId, employeeId, leaveType.id, from, to, days, payload.reason || null]
    );
    return insert.insertId;
  });

  await auditSafe(
    {
      action: audit().ACTIONS.CREATE,
      entity: "leave_request",
      entity_id: requestId,
      summary: `Leave request for ${days} day(s) created`,
    },
    { tenant_id: tenantId, username: ctx.username, role: ctx.role }
  );

  events().emit("leave.requested", {
    tenant_id: tenantId,
    leave_request_id: requestId,
    employee_id: employeeId,
    days,
  });

  return getLeaveRequest(tenantId, requestId);
}

/**
 * Approve a leave request: book the days, write the ledger and mark the
 * attendance of those days as `leave`.
 *
 * @param {number} tenantId
 * @param {number} requestId
 * @param {object} payload { note }
 * @param {object} ctx
 */
async function approveLeaveRequest(tenantId, requestId, payload = {}, ctx = {}) {
  const { withTransaction, queryOne } = db();

  const result = await withTransaction(async (conn) => {
    const rows = await conn.query(
      `SELECT * FROM leave_requests WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [requestId, tenantId]
    );
    const request = rows[0] && rows[0][0];
    if (!request) throw AppError.notFound("LEAVE_REQUEST_NOT_FOUND", "Leave request not found");
    if (request.status !== "pending") {
      throw AppError.conflict("LEAVE_ALREADY_REVIEWED", `The request is already ${request.status}`);
    }

    const leaveType = await getLeaveType(tenantId, request.leave_type_id);
    const days = Number(request.days || 0);
    const year = Number(String(request.from_date).slice(0, 4));

    const balanceRows = await conn.query(
      `SELECT * FROM leave_balances
        WHERE tenant_id = ? AND employee_id = ? AND leave_type_id = ? AND year = ? FOR UPDATE`,
      [tenantId, request.employee_id, request.leave_type_id, year]
    );
    const balance = balanceRows[0] && balanceRows[0][0];
    const current = computeLeaveBalance(balance || {});

    if (Number(leaveType.annual_quota || 0) > 0 && current.available < days) {
      throw AppError.conflict(
        "INSUFFICIENT_LEAVE_BALANCE",
        `Only ${current.available} day(s) are left on this leave type`
      );
    }

    const used = current.used + days;
    if (balance) {
      await conn.query(
        `UPDATE leave_balances SET used = ? WHERE id = ? AND tenant_id = ?`,
        [used, balance.id, tenantId]
      );
    } else {
      await conn.query(
        `INSERT INTO leave_balances (tenant_id, employee_id, leave_type_id, year, entitled, used, carried_forward)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          tenantId,
          request.employee_id,
          request.leave_type_id,
          year,
          Number(leaveType.annual_quota || 0),
          used,
          0,
        ]
      );
    }

    const available = Math.round((current.entitled + current.carried_forward - used) * 100) / 100;
    await conn.query(
      `INSERT INTO leave_ledger
         (tenant_id, employee_id, leave_type_id, leave_request_id, year, entry_type, days, balance_after, note, created_by)
       VALUES (?, ?, ?, ?, ?, 'usage', ?, ?, ?, ?)`,
      [
        tenantId,
        request.employee_id,
        request.leave_type_id,
        request.id,
        year,
        -days,
        available,
        payload.note || `Leave request #${request.id} approved`,
        ctx.username || null,
      ]
    );

    await conn.query(
      `UPDATE leave_requests
          SET status = 'approved', reviewed_by = ?, reviewed_at = NOW(), review_note = ?
        WHERE id = ? AND tenant_id = ?`,
      [ctx.username || null, payload.note || null, requestId, tenantId]
    );

    /* mark the attendance of the leave days */
    const holidays = await conn.query(
      `SELECT holiday_date FROM public_holidays WHERE tenant_id = ? AND holiday_date BETWEEN ? AND ?`,
      [tenantId, request.from_date, request.to_date]
    );
    const holidayDates = (holidays[0] || []).map((row) => row.holiday_date);
    const dates = leaveDates(request.from_date, request.to_date, { holidays: holidayDates });

    let marked = 0;
    for (const date of dates) {
      const existing = await conn.query(
        `SELECT * FROM attendance_entries
          WHERE tenant_id = ? AND employee_id = ? AND attendance_date = ? FOR UPDATE`,
        [tenantId, request.employee_id, date]
      );
      const entry = existing[0] && existing[0][0];

      if (entry) {
        await conn.query(
          `UPDATE attendance_entries
              SET status = 'leave', worked_minutes = 0, break_minutes = 0, overtime_minutes = 0,
                  late_minutes = 0, early_leave_minutes = 0, adjusted_by = ?
            WHERE id = ? AND tenant_id = ?`,
          [ctx.username || null, entry.id, tenantId]
        );
        await conn.query(
          `INSERT INTO attendance_adjustments
             (tenant_id, attendance_entry_id, employee_id, field_name, old_value, new_value, reason, adjusted_by)
           VALUES (?, ?, ?, 'status', ?, 'leave', ?, ?)`,
          [
            tenantId,
            entry.id,
            request.employee_id,
            entry.status,
            `Leave request #${request.id} approved`,
            ctx.username || null,
          ]
        );
      } else {
        const [insert] = await conn.query(
          `INSERT INTO attendance_entries
             (tenant_id, employee_id, attendance_date, status, clock_in_method, notes, adjusted_by)
           VALUES (?, ?, ?, 'leave', 'auto', ?, ?)`,
          [
            tenantId,
            request.employee_id,
            date,
            `Leave request #${request.id} approved`,
            ctx.username || null,
          ]
        );
        await conn.query(
          `INSERT INTO attendance_adjustments
             (tenant_id, attendance_entry_id, employee_id, field_name, old_value, new_value, reason, adjusted_by)
           VALUES (?, ?, ?, 'status', NULL, 'leave', ?, ?)`,
          [
            tenantId,
            insert.insertId,
            request.employee_id,
            `Leave request #${request.id} approved`,
            ctx.username || null,
          ]
        );
      }
      marked += 1;
    }

    const [updated] = await conn.query(
      `SELECT * FROM leave_requests WHERE id = ? AND tenant_id = ?`,
      [requestId, tenantId]
    );

    return { request: updated[0], days, available, marked_dates: marked };
  });

  await auditSafe(
    {
      action: audit().ACTIONS.APPROVAL,
      entity: "leave_request",
      entity_id: requestId,
      summary: `Leave request approved (${result.days} day(s))`,
      after: { status: "approved", available: result.available },
    },
    { tenant_id: tenantId, username: ctx.username, role: ctx.role }
  );

  events().emit("leave.approved", {
    tenant_id: tenantId,
    leave_request_id: requestId,
    employee_id: result.request.employee_id,
    days: result.days,
  });

  return { ...result.request, days: Number(result.request.days || 0) };
}

/**
 * Reject a leave request.
 *
 * @param {number} tenantId
 * @param {number} requestId
 * @param {object} payload { note }
 * @param {object} ctx
 */
async function rejectLeaveRequest(tenantId, requestId, payload = {}, ctx = {}) {
  const { withTransaction, queryOne } = db();

  const request = await withTransaction(async (conn) => {
    const rows = await conn.query(
      `SELECT * FROM leave_requests WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [requestId, tenantId]
    );
    const row = rows[0] && rows[0][0];
    if (!row) throw AppError.notFound("LEAVE_REQUEST_NOT_FOUND", "Leave request not found");
    if (row.status !== "pending") {
      throw AppError.conflict("LEAVE_ALREADY_REVIEWED", `The request is already ${row.status}`);
    }
    await conn.query(
      `UPDATE leave_requests
          SET status = 'rejected', reviewed_by = ?, reviewed_at = NOW(), review_note = ?
        WHERE id = ? AND tenant_id = ?`,
      [ctx.username || null, payload.note || null, requestId, tenantId]
    );
    const [updated] = await conn.query(
      `SELECT * FROM leave_requests WHERE id = ? AND tenant_id = ?`,
      [requestId, tenantId]
    );
    return updated[0];
  });

  await auditSafe(
    {
      action: audit().ACTIONS.APPROVAL,
      entity: "leave_request",
      entity_id: requestId,
      summary: "Leave request rejected",
      after: { status: "rejected" },
    },
    { tenant_id: tenantId, username: ctx.username, role: ctx.role }
  );

  events().emit("leave.rejected", {
    tenant_id: tenantId,
    leave_request_id: requestId,
  });

  return { ...request, days: Number(request.days || 0) };
}

/**
 * Cancel a leave request. An approved request is reversed: the days are
 * given back and the attendance of those days is reset.
 *
 * @param {number} tenantId
 * @param {number} requestId
 * @param {object} payload { note }
 * @param {object} ctx
 */
async function cancelLeaveRequest(tenantId, requestId, payload = {}, ctx = {}) {
  const { withTransaction } = db();

  const result = await withTransaction(async (conn) => {
    const rows = await conn.query(
      `SELECT * FROM leave_requests WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [requestId, tenantId]
    );
    const request = rows[0] && rows[0][0];
    if (!request) throw AppError.notFound("LEAVE_REQUEST_NOT_FOUND", "Leave request not found");
    if (!["pending", "approved"].includes(request.status)) {
      throw AppError.conflict("LEAVE_ALREADY_REVIEWED", `The request is already ${request.status}`);
    }

    const days = Number(request.days || 0);
    const year = Number(String(request.from_date).slice(0, 4));

    if (request.status === "approved") {
      const balanceRows = await conn.query(
        `SELECT * FROM leave_balances
          WHERE tenant_id = ? AND employee_id = ? AND leave_type_id = ? AND year = ? FOR UPDATE`,
        [tenantId, request.employee_id, request.leave_type_id, year]
      );
      const balance = balanceRows[0] && balanceRows[0][0];
      const current = computeLeaveBalance(balance || {});
      const used = Math.max(0, current.used - days);
      if (balance) {
        await conn.query(`UPDATE leave_balances SET used = ? WHERE id = ? AND tenant_id = ?`, [
          used,
          balance.id,
          tenantId,
        ]);
      }
      const available = Math.round((current.entitled + current.carried_forward - used) * 100) / 100;
      await conn.query(
        `INSERT INTO leave_ledger
           (tenant_id, employee_id, leave_type_id, leave_request_id, year, entry_type, days, balance_after, note, created_by)
         VALUES (?, ?, ?, ?, ?, 'reversal', ?, ?, ?, ?)`,
        [
          tenantId,
          request.employee_id,
          request.leave_type_id,
          request.id,
          year,
          days,
          available,
          `Leave request #${request.id} cancelled`,
          ctx.username || null,
        ]
      );

      const holidays = await conn.query(
        `SELECT holiday_date FROM public_holidays WHERE tenant_id = ? AND holiday_date BETWEEN ? AND ?`,
        [tenantId, request.from_date, request.to_date]
      );
      const holidayDates = (holidays[0] || []).map((row) => row.holiday_date);
      const dates = leaveDates(request.from_date, request.to_date, { holidays: holidayDates });
      for (const date of dates) {
        await conn.query(
          `UPDATE attendance_entries
              SET status = 'absent', worked_minutes = 0, break_minutes = 0, overtime_minutes = 0,
                  late_minutes = 0, early_leave_minutes = 0, adjusted_by = ?
            WHERE tenant_id = ? AND employee_id = ? AND attendance_date = ? AND status = 'leave'`,
          [ctx.username || null, tenantId, request.employee_id, date]
        );
      }
    }

    await conn.query(
      `UPDATE leave_requests
          SET status = 'cancelled', reviewed_by = ?, reviewed_at = NOW(), review_note = ?
        WHERE id = ? AND tenant_id = ?`,
      [ctx.username || null, payload.note || null, requestId, tenantId]
    );

    const [updated] = await conn.query(
      `SELECT * FROM leave_requests WHERE id = ? AND tenant_id = ?`,
      [requestId, tenantId]
    );
    return updated[0];
  });

  await auditSafe(
    {
      action: audit().ACTIONS.UPDATE,
      entity: "leave_request",
      entity_id: requestId,
      summary: "Leave request cancelled",
      after: { status: "cancelled" },
    },
    { tenant_id: tenantId, username: ctx.username, role: ctx.role }
  );

  events().emit("leave.cancelled", {
    tenant_id: tenantId,
    leave_request_id: requestId,
  });

  return { ...result, days: Number(result.days || 0) };
}

/* ========================================================================== */
/* Balances and ledger                                                         */
/* ========================================================================== */

/**
 * The leave balances of a tenant.
 * @param {number} tenantId
 * @param {object} [filters] { employee_id, year }
 */
async function listLeaveBalances(tenantId, filters = {}) {
  const { query } = db();
  const year = Number(filters.year) || new Date().getFullYear();

  const where = ["lb.tenant_id = ?", "lb.year = ?"];
  const params = [tenantId, year];

  if (filters.employee_id) {
    where.push("lb.employee_id = ?");
    params.push(filters.employee_id);
  }

  const rows = await query(
    `SELECT lb.*, e.full_name AS employee_name, e.employee_code, lt.name AS leave_type_name
       FROM leave_balances lb
       JOIN employees e ON e.id = lb.employee_id AND e.tenant_id = lb.tenant_id
       JOIN leave_types lt ON lt.id = lb.leave_type_id AND lt.tenant_id = lb.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY e.full_name ASC, lt.name ASC`,
    params
  );

  return rows.map((row) => ({ ...row, ...computeLeaveBalance(row) }));
}

/**
 * Set the entitlement / carry forward of one leave balance.
 *
 * @param {number} tenantId
 * @param {object} payload { employee_id, leave_type_id, year, entitled, carried_forward, note }
 * @param {object} ctx
 */
async function setLeaveBalance(tenantId, payload = {}, ctx = {}) {
  const { withTransaction } = db();
  const employeeId = Number(payload.employee_id);
  const leaveTypeId = Number(payload.leave_type_id);
  const year = Number(payload.year) || new Date().getFullYear();

  if (!Number.isInteger(employeeId) || employeeId <= 0) {
    throw AppError.badRequest("INVALID_EMPLOYEE", "A valid employee_id is required");
  }
  if (!Number.isInteger(leaveTypeId) || leaveTypeId <= 0) {
    throw AppError.badRequest("INVALID_LEAVE_TYPE", "A valid leave_type_id is required");
  }

  const entitled = payload.entitled === undefined ? null : Number(payload.entitled);
  const carriedForward =
    payload.carried_forward === undefined ? null : Number(payload.carried_forward);

  if (entitled !== null && (!Number.isFinite(entitled) || entitled < 0)) {
    throw AppError.badRequest("INVALID_AMOUNT", "entitled must be a positive number");
  }
  if (carriedForward !== null && (!Number.isFinite(carriedForward) || carriedForward < 0)) {
    throw AppError.badRequest("INVALID_AMOUNT", "carried_forward must be a positive number");
  }

  const result = await withTransaction(async (conn) => {
    const rows = await conn.query(
      `SELECT * FROM leave_balances
        WHERE tenant_id = ? AND employee_id = ? AND leave_type_id = ? AND year = ? FOR UPDATE`,
      [tenantId, employeeId, leaveTypeId, year]
    );
    const balance = rows[0] && rows[0][0];

    const current = computeLeaveBalance(balance || {});
    const previousEntitled = current.entitled;
    const previousCarried = current.carried_forward;
    const nextEntitled = entitled === null ? current.entitled : entitled;
    const nextCarried = carriedForward === null ? current.carried_forward : carriedForward;

    if (balance) {
      await conn.query(
        `UPDATE leave_balances SET entitled = ?, carried_forward = ? WHERE id = ? AND tenant_id = ?`,
        [nextEntitled, nextCarried, balance.id, tenantId]
      );
    } else {
      await conn.query(
        `INSERT INTO leave_balances (tenant_id, employee_id, leave_type_id, year, entitled, used, carried_forward)
         VALUES (?, ?, ?, ?, ?, 0, ?)`,
        [tenantId, employeeId, leaveTypeId, year, nextEntitled, nextCarried]
      );
    }

    if (entitled !== null) {
      await conn.query(
        `INSERT INTO leave_ledger
           (tenant_id, employee_id, leave_type_id, year, entry_type, days, balance_after, note, created_by)
         VALUES (?, ?, ?, ?, 'accrual', ?, ?, ?, ?)`,
        [
          tenantId,
          employeeId,
          leaveTypeId,
          year,
          entitled - previousEntitled,
          Math.round((nextEntitled + nextCarried - current.used) * 100) / 100,
          payload.note || "Entitlement updated",
          ctx.username || null,
        ]
      );
    }
    if (carriedForward !== null) {
      await conn.query(
        `INSERT INTO leave_ledger
           (tenant_id, employee_id, leave_type_id, year, entry_type, days, balance_after, note, created_by)
         VALUES (?, ?, ?, ?, 'carry_forward', ?, ?, ?, ?)`,
        [
          tenantId,
          employeeId,
          leaveTypeId,
          year,
          carriedForward - previousCarried,
          Math.round((nextEntitled + nextCarried - current.used) * 100) / 100,
          payload.note || "Carry forward updated",
          ctx.username || null,
        ]
      );
    }

    const [updated] = await conn.query(
      `SELECT * FROM leave_balances WHERE tenant_id = ? AND employee_id = ? AND leave_type_id = ? AND year = ?`,
      [tenantId, employeeId, leaveTypeId, year]
    );
    return updated[0];
  });

  await auditSafe(
    {
      action: audit().ACTIONS.UPDATE,
      entity: "leave_balance",
      entity_id: result.id,
      summary: "Leave balance updated",
      after: { entitled: Number(result.entitled), carried_forward: Number(result.carried_forward) },
    },
    { tenant_id: tenantId, username: ctx.username, role: ctx.role }
  );

  events().emit("leave.balance_updated", {
    tenant_id: tenantId,
    employee_id: employeeId,
    leave_type_id: leaveTypeId,
    year,
  });

  return { ...result, ...computeLeaveBalance(result) };
}

/**
 * The leave ledger of a tenant.
 * @param {number} tenantId
 * @param {object} [filters] { employee_id, year, limit }
 */
async function listLeaveLedger(tenantId, filters = {}) {
  const { query } = db();
  const where = ["ll.tenant_id = ?"];
  const params = [tenantId];

  if (filters.employee_id) {
    where.push("ll.employee_id = ?");
    params.push(filters.employee_id);
  }
  if (filters.year) {
    where.push("ll.year = ?");
    params.push(filters.year);
  }
  if (filters.leave_type_id) {
    where.push("ll.leave_type_id = ?");
    params.push(filters.leave_type_id);
  }

  const limit = Math.min(500, Math.max(1, Number(filters.limit) || 200));

  const rows = await query(
    `SELECT ll.*, e.full_name AS employee_name, lt.name AS leave_type_name
       FROM leave_ledger ll
       JOIN employees e ON e.id = ll.employee_id AND e.tenant_id = ll.tenant_id
       JOIN leave_types lt ON lt.id = ll.leave_type_id AND lt.tenant_id = ll.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY ll.id DESC
      LIMIT ?`,
    [...params, limit]
  );

  return rows.map((row) => ({ ...row, days: Number(row.days || 0), balance_after: Number(row.balance_after || 0) }));
}

/**
 * Write an audit entry without breaking the business operation.
 */
async function auditSafe(entry, ctx) {
  try {
    await audit().record(entry, ctx);
  } catch (error) {
    /* audit must not break the operation */
  }
}

module.exports = {
  LEAVE_STATUSES,
  LEDGER_ENTRY_TYPES,
  // pure
  parseDate,
  formatDate,
  dateRange,
  countLeaveDays,
  computeLeaveBalance,
  leaveDates,
  // db
  listLeaveTypes,
  getLeaveType,
  createLeaveType,
  updateLeaveType,
  deleteLeaveType,
  listLeaveRequests,
  getLeaveRequest,
  createLeaveRequest,
  approveLeaveRequest,
  rejectLeaveRequest,
  cancelLeaveRequest,
  listLeaveBalances,
  setLeaveBalance,
  listLeaveLedger,
};
