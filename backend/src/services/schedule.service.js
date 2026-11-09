/**
 * Shift templates and the weekly roster.
 *
 * The roster is built from `shift_templates` (a reusable "morning shift",
 * "late night" …) and stored in `employee_shifts`. Before anything is written
 * the plan is checked for conflicts — overlapping shifts, shifts on a public
 * holiday and shifts that break the max hours rule. The conflicts are
 * returned to the caller, they are never silently dropped.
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

let _holidays = null;
function holidays() {
  if (!_holidays) _holidays = require("./holiday.service");
  return _holidays;
}

const {
  SHIFT_STATUSES, CONFLICT_TYPES, parseDate, formatDate, timeToMinutes,
  normalizeTime, daysBetween, addDays, startOfWeek, shiftWindow,
  isHolidayDate, expandWeekPlan, detectConflicts, shiftDates,
} = require("./schedule/pure");

/* ========================================================================== */
/* DB helpers                                                                  */
/* ========================================================================== */

/**
 * The shift templates of a tenant.
 * @param {number} tenantId
 */
async function listShiftTemplates(tenantId) {
  const { query } = db();
  const rows = await query(
    `SELECT st.*, (SELECT COUNT(*) FROM employee_shifts es WHERE es.shift_template_id = st.id AND es.tenant_id = st.tenant_id) AS usage_count
       FROM shift_templates st
      WHERE st.tenant_id = ?
      ORDER BY st.is_active DESC, st.name ASC`,
    [tenantId]
  );
  return rows.map((row) => ({ ...row, is_active: !!row.is_active }));
}

/**
 * One shift template of a tenant.
 * @param {number} tenantId
 * @param {number} templateId
 */
async function getShiftTemplate(tenantId, templateId) {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT * FROM shift_templates WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [templateId, tenantId]
  );
  if (!row) throw AppError.notFound("SHIFT_TEMPLATE_NOT_FOUND", "Shift template not found");
  return { ...row, is_active: !!row.is_active };
}

/**
 * Create a shift template.
 * @param {number} tenantId
 * @param {object} payload
 */
async function createShiftTemplate(tenantId, payload = {}) {
  const { withTransaction } = db();
  const name = String(payload.name || "").trim();
  if (!name) throw AppError.badRequest("NAME_REQUIRED", "The template name is required");

  const startTime = normalizeTime(payload.start_time);
  const endTime = normalizeTime(payload.end_time);
  const breakMinutes = Math.max(0, Number(payload.break_minutes || 0));
  const graceMinutes = Math.max(0, Number(payload.grace_minutes ?? 10));

  const id = await withTransaction(async (conn) => {
    const [insert] = await conn.query(
      `INSERT INTO shift_templates (tenant_id, name, start_time, end_time, break_minutes, grace_minutes, color, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        name,
        startTime,
        endTime,
        breakMinutes,
        graceMinutes,
        payload.color || null,
        payload.is_active === false ? 0 : 1,
      ]
    );
    return insert.insertId;
  });

  await auditSafe(
    { action: audit().ACTIONS.CREATE, entity: "shift_template", entity_id: id, summary: `Shift template ${name} created` },
    { tenant_id: tenantId, username: payload.username }
  );
  return getShiftTemplate(tenantId, id);
}

/**
 * Update a shift template.
 * @param {number} tenantId
 * @param {number} templateId
 * @param {object} payload
 */
async function updateShiftTemplate(tenantId, templateId, payload = {}) {
  const { queryOne } = db();
  const existing = await queryOne(
    `SELECT * FROM shift_templates WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [templateId, tenantId]
  );
  if (!existing) throw AppError.notFound("SHIFT_TEMPLATE_NOT_FOUND", "Shift template not found");

  const fields = {};
  if (payload.name !== undefined) {
    const name = String(payload.name || "").trim();
    if (!name) throw AppError.badRequest("NAME_REQUIRED", "The template name is required");
    fields.name = name;
  }
  if (payload.start_time !== undefined) fields.start_time = normalizeTime(payload.start_time);
  if (payload.end_time !== undefined) fields.end_time = normalizeTime(payload.end_time);
  if (payload.break_minutes !== undefined) fields.break_minutes = Math.max(0, Number(payload.break_minutes || 0));
  if (payload.grace_minutes !== undefined) fields.grace_minutes = Math.max(0, Number(payload.grace_minutes || 0));
  if (payload.color !== undefined) fields.color = payload.color || null;
  if (payload.is_active !== undefined) fields.is_active = payload.is_active ? 1 : 0;

  if (Object.keys(fields).length) {
    const setSql = Object.keys(fields).map((c) => `${c} = ?`).join(", ");
    await db().query(`UPDATE shift_templates SET ${setSql} WHERE id = ? AND tenant_id = ?`, [
      ...Object.values(fields),
      templateId,
      tenantId,
    ]);
    await auditSafe(
      { action: audit().ACTIONS.UPDATE, entity: "shift_template", entity_id: templateId, summary: "Shift template updated", after: fields },
      { tenant_id: tenantId, username: payload.username }
    );
  }

  return getShiftTemplate(tenantId, templateId);
}

/**
 * Delete a shift template.
 * @param {number} tenantId
 * @param {number} templateId
 */
async function deleteShiftTemplate(tenantId, templateId) {
  const { queryOne, withTransaction } = db();
  const existing = await queryOne(
    `SELECT id FROM shift_templates WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [templateId, tenantId]
  );
  if (!existing) throw AppError.notFound("SHIFT_TEMPLATE_NOT_FOUND", "Shift template not found");

  await withTransaction(async (conn) => {
    await conn.query(`DELETE FROM shift_templates WHERE id = ? AND tenant_id = ?`, [templateId, tenantId]);
  });

  await auditSafe(
    { action: audit().ACTIONS.DELETE, entity: "shift_template", entity_id: templateId, summary: "Shift template deleted" },
    { tenant_id: tenantId }
  );
  return { id: templateId, deleted: true };
}

/**
 * The roster of a period.
 * @param {number} tenantId
 * @param {object} filters { from, to, outlet_id, employee_id }
 */
async function listRoster(tenantId, filters = {}) {
  const { query } = db();
  const where = ["es.tenant_id = ?"];
  const params = [tenantId];

  if (filters.from) {
    where.push("es.shift_date >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    where.push("es.shift_date <= ?");
    params.push(filters.to);
  }
  if (filters.outlet_id) {
    where.push("es.outlet_id = ?");
    params.push(filters.outlet_id);
  }
  if (filters.employee_id) {
    where.push("es.employee_id = ?");
    params.push(filters.employee_id);
  }

  const rows = await query(
    `SELECT es.*, e.full_name AS employee_name, e.employee_code, e.designation,
            d.name AS department_name, st.name AS template_name
       FROM employee_shifts es
       JOIN employees e ON e.id = es.employee_id AND e.tenant_id = es.tenant_id
       LEFT JOIN departments d ON d.id = e.department_id AND d.tenant_id = e.tenant_id
       LEFT JOIN shift_templates st ON st.id = es.shift_template_id AND st.tenant_id = es.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY es.shift_date ASC, es.start_time ASC, e.full_name ASC`,
    params
  );

  return rows.map((row) => ({
    ...row,
    scheduled_minutes: (() => {
      const start = timeToMinutes(row.start_time);
      const end = timeToMinutes(row.end_time);
      if (start === null || end === null) return 0;
      return end <= start ? end + 1440 - start : end - start;
    })(),
  }));
}

/**
 * The shifts already stored for a period (used for the conflict detection).
 * @param {number} tenantId
 * @param {string} from
 * @param {string} to
 */
async function loadExistingShifts(tenantId, from, to) {
  const { query } = db();
  return query(
    `SELECT es.id, es.employee_id, es.shift_date, es.start_time, es.end_time, es.break_minutes
       FROM employee_shifts es
      WHERE es.tenant_id = ? AND es.shift_date >= ? AND es.shift_date <= ?`,
    [tenantId, from, to]
  );
}

/**
 * Create a week of shifts.
 *
 * @param {number} tenantId
 * @param {object} payload { week_start, assignments, shifts, outlet_id, role, strict }
 * @param {object} ctx
 */
async function createWeekRoster(tenantId, payload = {}, ctx = {}) {
  const { withTransaction, query } = db();
  const weekStart = startOfWeek(payload.week_start);
  if (!weekStart) {
    throw AppError.badRequest("INVALID_DATE", "week_start must be an ISO date (YYYY-MM-DD)");
  }
  const weekEnd = addDays(weekStart, 6);

  const templates = {};
  for (const id of payload.assignments || []) {
    if (id && id.template_id) {
      templates[id.template_id] = await getShiftTemplate(tenantId, id.template_id);
    }
  }

  const drafts = expandWeekPlan({ ...payload, week_start: weekStart, templates });

  if (!drafts.length) {
    throw AppError.badRequest("EMPTY_PLAN", "The roster plan does not contain any shift");
  }

  const existing = await loadExistingShifts(tenantId, weekStart, weekEnd);
  const holidayMap = await holidays().getHolidayMap(tenantId, { from: weekStart, to: weekEnd });
  const settings = await getRosterSettings(tenantId);

  const conflicts = detectConflicts(drafts, {
    existingShifts: existing,
    holidayMap,
    maxDailyMinutes: settings.max_daily_minutes,
    maxWeeklyMinutes: settings.max_weekly_minutes,
    baseDate: weekStart,
  });

  const blocked = new Set();
  for (const conflict of conflicts) {
    if (conflict.severity !== "error" || !conflict.shift) continue;
    blocked.add(
      `${conflict.shift.employee_id}|${conflict.shift.shift_date}|${conflict.shift.start_time}`
    );
  }

  if (payload.strict && conflicts.length) {
    return { created: [], conflicts, week_start: weekStart, week_end: weekEnd };
  }

  const created = await withTransaction(async (conn) => {
    const inserted = [];
    for (const draft of drafts) {
      const key = `${draft.employee_id}|${draft.shift_date}|${draft.start_time}`;
      if (blocked.has(key)) continue;
      const [insert] = await conn.query(
        `INSERT INTO employee_shifts
           (tenant_id, employee_id, outlet_id, shift_date, shift_template_id, start_time, end_time,
            break_minutes, role, status, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?)`,
        [
          tenantId,
          draft.employee_id,
          draft.outlet_id,
          draft.shift_date,
          draft.shift_template_id,
          draft.start_time,
          draft.end_time,
          draft.break_minutes,
          draft.role,
          ctx.username || null,
        ]
      );
      inserted.push({ id: insert.insertId, ...draft });
    }
    return inserted;
  });

  await auditSafe(
    {
      action: audit().ACTIONS.CREATE,
      entity: "roster",
      entity_id: weekStart,
      summary: `Roster week ${weekStart} created (${created.length} shifts, ${conflicts.length} conflicts)`,
      meta: { conflicts: conflicts.length },
    },
    { tenant_id: tenantId, username: ctx.username, role: ctx.role }
  );

  events().emit("schedule.roster_created", {
    tenant_id: tenantId,
    week_start: weekStart,
    shifts: created.length,
    conflicts: conflicts.length,
  });

  return { created, conflicts, week_start: weekStart, week_end: weekEnd };
}

/**
 * Copy a roster week onto another week.
 *
 * @param {number} tenantId
 * @param {object} payload { source_week, target_week, employee_ids, outlet_id, strict }
 * @param {object} ctx
 */
async function copyWeekRoster(tenantId, payload = {}, ctx = {}) {
  const sourceStart = startOfWeek(payload.source_week);
  const targetStart = startOfWeek(payload.target_week);
  if (!sourceStart) {
    throw AppError.badRequest("INVALID_DATE", "source_week must be an ISO date (YYYY-MM-DD)");
  }
  if (!targetStart) {
    throw AppError.badRequest("INVALID_DATE", "target_week must be an ISO date (YYYY-MM-DD)");
  }

  const sourceEnd = addDays(sourceStart, 6);
  const sourceShifts = await loadExistingShifts(tenantId, sourceStart, sourceEnd);
  if (!sourceShifts.length) {
    throw AppError.notFound("ROSTER_EMPTY", "There is no roster in the source week");
  }

  const filtered = sourceShifts.filter(
    (shift) =>
      !payload.employee_ids ||
      !payload.employee_ids.length ||
      payload.employee_ids.map(Number).includes(Number(shift.employee_id))
  );

  const offset = daysBetween(sourceStart, targetStart);
  const drafts = shiftDates(
    filtered.map((shift) => ({
      employee_id: shift.employee_id,
      shift_date: shift.shift_date,
      start_time: normalizeTime(shift.start_time),
      end_time: normalizeTime(shift.end_time),
      break_minutes: Number(shift.break_minutes || 0),
      role: payload.role || null,
      outlet_id: payload.outlet_id !== undefined ? payload.outlet_id : shift.outlet_id || null,
      shift_template_id: shift.shift_template_id || null,
    })),
    offset
  );

  const targetEnd = addDays(targetStart, 6);
  const existing = await loadExistingShifts(tenantId, targetStart, targetEnd);
  const holidayMap = await holidays().getHolidayMap(tenantId, { from: targetStart, to: targetEnd });
  const settings = await getRosterSettings(tenantId);

  const conflicts = detectConflicts(drafts, {
    existingShifts: existing,
    holidayMap,
    maxDailyMinutes: settings.max_daily_minutes,
    maxWeeklyMinutes: settings.max_weekly_minutes,
    baseDate: targetStart,
  });

  const blocked = new Set();
  for (const conflict of conflicts) {
    if (conflict.severity !== "error" || !conflict.shift) continue;
    blocked.add(
      `${conflict.shift.employee_id}|${conflict.shift.shift_date}|${conflict.shift.start_time}`
    );
  }

  if (payload.strict && conflicts.length) {
    return { created: [], conflicts, week_start: targetStart, week_end: targetEnd };
  }

  const created = await withTransaction(async (conn) => {
    const inserted = [];
    for (const draft of drafts) {
      const key = `${draft.employee_id}|${draft.shift_date}|${draft.start_time}`;
      if (blocked.has(key)) continue;
      const [insert] = await conn.query(
        `INSERT INTO employee_shifts
           (tenant_id, employee_id, outlet_id, shift_date, shift_template_id, start_time, end_time,
            break_minutes, role, status, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?)`,
        [
          tenantId,
          draft.employee_id,
          draft.outlet_id,
          draft.shift_date,
          draft.shift_template_id,
          draft.start_time,
          draft.end_time,
          draft.break_minutes,
          draft.role,
          ctx.username || null,
        ]
      );
      inserted.push({ id: insert.insertId, ...draft });
    }
    return inserted;
  });

  await auditSafe(
    {
      action: audit().ACTIONS.CREATE,
      entity: "roster",
      entity_id: targetStart,
      summary: `Roster week ${sourceStart} copied to ${targetStart}`,
    },
    { tenant_id: tenantId, username: ctx.username, role: ctx.role }
  );

  events().emit("schedule.roster_copied", {
    tenant_id: tenantId,
    source_week: sourceStart,
    target_week: targetStart,
    shifts: created.length,
    conflicts: conflicts.length,
  });

  return { created, conflicts, week_start: targetStart, week_end: targetEnd };
}

/**
 * Update one shift of the roster.
 * @param {number} tenantId
 * @param {number} shiftId
 * @param {object} payload
 */
async function updateShift(tenantId, shiftId, payload = {}) {
  const { queryOne } = db();
  const existing = await queryOne(
    `SELECT * FROM employee_shifts WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [shiftId, tenantId]
  );
  if (!existing) throw AppError.notFound("SHIFT_NOT_FOUND", "Shift not found");

  const fields = {};
  if (payload.start_time !== undefined) fields.start_time = normalizeTime(payload.start_time);
  if (payload.end_time !== undefined) fields.end_time = normalizeTime(payload.end_time);
  if (payload.break_minutes !== undefined) fields.break_minutes = Math.max(0, Number(payload.break_minutes || 0));
  if (payload.role !== undefined) fields.role = payload.role || null;
  if (payload.outlet_id !== undefined) fields.outlet_id = payload.outlet_id || null;
  if (payload.status !== undefined) {
    if (!SHIFT_STATUSES.includes(payload.status)) {
      throw AppError.badRequest("INVALID_STATUS", "Invalid shift status");
    }
    fields.status = payload.status;
  }
  if (payload.shift_template_id !== undefined) fields.shift_template_id = payload.shift_template_id || null;

  if (Object.keys(fields).length) {
    const setSql = Object.keys(fields).map((c) => `${c} = ?`).join(", ");
    await db().query(`UPDATE employee_shifts SET ${setSql} WHERE id = ? AND tenant_id = ?`, [
      ...Object.values(fields),
      shiftId,
      tenantId,
    ]);
    await auditSafe(
      { action: audit().ACTIONS.UPDATE, entity: "roster_shift", entity_id: shiftId, summary: "Roster shift updated", after: fields },
      { tenant_id: tenantId, username: payload.username }
    );
  }

  const row = await queryOne(`SELECT * FROM employee_shifts WHERE id = ? AND tenant_id = ?`, [shiftId, tenantId]);
  return row;
}

/**
 * Delete one shift of the roster.
 * @param {number} tenantId
 * @param {number} shiftId
 */
async function deleteShift(tenantId, shiftId) {
  const { queryOne, withTransaction } = db();
  const existing = await queryOne(
    `SELECT id FROM employee_shifts WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [shiftId, tenantId]
  );
  if (!existing) throw AppError.notFound("SHIFT_NOT_FOUND", "Shift not found");

  await withTransaction(async (conn) => {
    await conn.query(`DELETE FROM employee_shifts WHERE id = ? AND tenant_id = ?`, [shiftId, tenantId]);
  });

  await auditSafe(
    { action: audit().ACTIONS.DELETE, entity: "roster_shift", entity_id: shiftId, summary: "Roster shift deleted" },
    { tenant_id: tenantId }
  );
  return { id: shiftId, deleted: true };
}

/**
 * The roster rules of a tenant.
 * @param {number} tenantId
 * @returns {Promise<object>}
 */
async function getRosterSettings(tenantId) {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT * FROM workforce_settings WHERE tenant_id = ? LIMIT 1`,
    [tenantId]
  );
  return {
    max_daily_minutes: Number(row?.max_daily_minutes ?? 720),
    max_weekly_minutes: Number(row?.max_weekly_minutes ?? 3600),
    overtime_threshold_minutes: Number(row?.overtime_threshold_minutes ?? 480),
    default_grace_minutes: Number(row?.default_grace_minutes ?? 10),
    default_break_minutes: Number(row?.default_break_minutes ?? 60),
    weekly_working_days: Number(row?.weekly_working_days ?? 6),
  };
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
  SHIFT_STATUSES, CONFLICT_TYPES,
  parseDate, formatDate, timeToMinutes, normalizeTime, daysBetween, addDays,
  startOfWeek, shiftWindow, isHolidayDate, expandWeekPlan, detectConflicts, shiftDates,
  listShiftTemplates, getShiftTemplate, createShiftTemplate, updateShiftTemplate,
  deleteShiftTemplate, listRoster, createWeekRoster, copyWeekRoster, updateShift,
  deleteShift, getRosterSettings,
};
