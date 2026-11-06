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

const SHIFT_STATUSES = Object.freeze(["scheduled", "confirmed", "swapped", "completed", "absent"]);

const CONFLICT_TYPES = Object.freeze({
  OVERLAP: "OVERLAP",
  HOLIDAY: "HOLIDAY",
  MAX_DAILY_HOURS: "MAX_DAILY_HOURS",
  MAX_WEEKLY_HOURS: "MAX_WEEKLY_HOURS",
  DUPLICATE: "DUPLICATE",
  OUTSIDE_PERIOD: "OUTSIDE_PERIOD",
});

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
 * Minutes since midnight of a `TIME` value.
 * @param {string} value
 * @returns {number|null}
 */
function timeToMinutes(value) {
  if (value === null || value === undefined || value === "") return null;
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(value).trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Normalise a time to the `HH:MM:SS` shape MySQL expects.
 * @param {string} value
 * @returns {string}
 */
function normalizeTime(value) {
  const minutes = timeToMinutes(value);
  if (minutes === null) {
    throw AppError.badRequest("INVALID_TIME", "Times must be given as HH:MM or HH:MM:SS");
  }
  const hours = String(Math.floor(minutes / 60)).padStart(2, "0");
  const rest = String(minutes % 60).padStart(2, "0");
  return `${hours}:${rest}:00`;
}

/**
 * The number of days between two dates.
 * @param {string} from `YYYY-MM-DD`
 * @param {string} to `YYYY-MM-DD`
 * @returns {number}
 */
function daysBetween(from, to) {
  const start = parseDate(from);
  const end = parseDate(to);
  if (!start || !end) return 0;
  return Math.round((end.getTime() - start.getTime()) / 86400000);
}

/**
 * Add a number of days to a date.
 * @param {string} date `YYYY-MM-DD`
 * @param {number} days
 * @returns {string}
 */
function addDays(date, days) {
  const parsed = parseDate(date);
  if (!parsed) return null;
  parsed.setDate(parsed.getDate() + days);
  return formatDate(parsed);
}

/**
 * The Monday of the week a date belongs to.
 * @param {string} date `YYYY-MM-DD`
 * @returns {string}
 */
function startOfWeek(date) {
  const parsed = parseDate(date);
  if (!parsed) return null;
  const weekday = parsed.getDay(); // 0 = Sunday
  const offset = weekday === 0 ? -6 : 1 - weekday;
  parsed.setDate(parsed.getDate() + offset);
  return formatDate(parsed);
}

/**
 * The absolute minute window of a shift, relative to a base date.
 *
 * A shift that ends before it starts crosses midnight and therefore ends on
 * the next day.
 *
 * @param {object} shift { shift_date, start_time, end_time }
 * @param {string} baseDate `YYYY-MM-DD` the reference day
 * @returns {{startAbs:number, endAbs:number, minutes:number}|null}
 */
function shiftWindow(shift, baseDate) {
  const start = timeToMinutes(shift.start_time);
  const end = timeToMinutes(shift.end_time);
  if (start === null || end === null) return null;
  const dayIndex = daysBetween(baseDate, shift.shift_date);
  const startAbs = dayIndex * 1440 + start;
  let endAbs = dayIndex * 1440 + end;
  if (end <= start) endAbs += 1440;
  return { startAbs, endAbs, minutes: endAbs - startAbs };
}

/**
 * Expand a weekly plan into the individual shifts it asks for.
 *
 * @param {object} plan
 * @param {string} plan.week_start `YYYY-MM-DD` the Monday of the week
 * @param {Array} plan.assignments [{ employee_id, template, days: [1..7], ... }]
 * @param {Array} [plan.shifts] explicit shifts [{ employee_id, shift_date, ... }]
 * @param {object} [templates] map of template id -> template row
 * @returns {Array} shift drafts
 */
function expandWeekPlan(plan = {}) {
  const weekStart = plan.week_start;
  if (!parseDate(weekStart)) {
    throw AppError.badRequest("INVALID_DATE", "week_start must be an ISO date (YYYY-MM-DD)");
  }

  const templates = plan.templates || {};
  const drafts = [];

  for (const assignment of plan.assignments || []) {
    const employeeId = Number(assignment.employee_id);
    if (!Number.isInteger(employeeId) || employeeId <= 0) {
      throw AppError.badRequest("INVALID_EMPLOYEE", "Every assignment needs a valid employee_id");
    }

    const template = assignment.template || templates[assignment.template_id];
    const startTime = normalizeTime(assignment.start_time || (template && template.start_time));
    const endTime = normalizeTime(assignment.end_time || (template && template.end_time));
    const breakMinutes =
      assignment.break_minutes !== undefined && assignment.break_minutes !== null
        ? Math.max(0, Number(assignment.break_minutes))
        : Number((template && template.break_minutes) || 0);

    const days = Array.isArray(assignment.days) && assignment.days.length
      ? assignment.days.map(Number)
      : [1, 2, 3, 4, 5];

    for (const day of days) {
      if (!Number.isInteger(day) || day < 1 || day > 7) {
        throw AppError.badRequest("INVALID_DAY", "Days must be numbers between 1 (Monday) and 7 (Sunday)");
      }
      drafts.push({
        employee_id: employeeId,
        shift_date: addDays(weekStart, day - 1),
        start_time: startTime,
        end_time: endTime,
        break_minutes: breakMinutes,
        role: assignment.role || plan.role || null,
        outlet_id: assignment.outlet_id !== undefined ? assignment.outlet_id : plan.outlet_id || null,
        shift_template_id: assignment.template_id || (template ? template.id : null) || null,
      });
    }
  }

  for (const shift of plan.shifts || []) {
    const employeeId = Number(shift.employee_id);
    if (!Number.isInteger(employeeId) || employeeId <= 0) {
      throw AppError.badRequest("INVALID_EMPLOYEE", "Every shift needs a valid employee_id");
    }
    if (!parseDate(shift.shift_date)) {
      throw AppError.badRequest("INVALID_DATE", "Every shift needs an ISO shift_date");
    }
    drafts.push({
      employee_id: employeeId,
      shift_date: shift.shift_date,
      start_time: normalizeTime(shift.start_time),
      end_time: normalizeTime(shift.end_time),
      break_minutes: Math.max(0, Number(shift.break_minutes || 0)),
      role: shift.role || plan.role || null,
      outlet_id: shift.outlet_id !== undefined ? shift.outlet_id : plan.outlet_id || null,
      shift_template_id: shift.shift_template_id || shift.template_id || null,
    });
  }

  return drafts;
}

/**
 * Whether a date is a public holiday.
 *
 * @param {object|string[]} holidayMap `YYYY-MM-DD` -> holiday
 * @param {string} date
 * @returns {boolean}
 */
function isHolidayDate(holidayMap, date) {
  if (!holidayMap || !date) return false;
  if (Array.isArray(holidayMap)) return holidayMap.includes(date);
  return Object.prototype.hasOwnProperty.call(holidayMap, date);
}

/**
 * Detect every conflict of a roster plan.
 *
 * @param {Array} drafts the shifts the plan wants to create
 * @param {object} context
 * @param {Array} [context.existingShifts] shifts already stored
 * @param {object} [context.holidayMap] `YYYY-MM-DD` -> holiday
 * @param {number} [context.maxDailyMinutes]
 * @param {number} [context.maxWeeklyMinutes]
 * @param {string} [context.baseDate] reference day for the absolute windows
 * @returns {Array} conflicts
 */
function detectConflicts(drafts = [], context = {}) {
  const {
    existingShifts = [],
    holidayMap = {},
    maxDailyMinutes = null,
    maxWeeklyMinutes = null,
    baseDate = null,
  } = context;

  const anchor = baseDate || (drafts[0] && drafts[0].shift_date) || null;
  const conflicts = [];

  /* --- shifts on a public holiday ---------------------------------------- */
  for (const draft of drafts) {
    if (isHolidayDate(holidayMap, draft.shift_date)) {
      conflicts.push({
        type: CONFLICT_TYPES.HOLIDAY,
        severity: "warning",
        employee_id: draft.employee_id,
        shift_date: draft.shift_date,
        message: `Shift on a public holiday (${holidayMap[draft.shift_date].name})`,
        shift: draft,
      });
    }
  }

  /* --- duplicate (employee, date, start) --------------------------------- */
  const seen = new Map();
  for (const draft of drafts) {
    const key = `${draft.employee_id}|${draft.shift_date}|${draft.start_time}`;
    if (seen.has(key)) {
      conflicts.push({
        type: CONFLICT_TYPES.DUPLICATE,
        severity: "error",
        employee_id: draft.employee_id,
        shift_date: draft.shift_date,
        message: "The plan contains the same shift twice",
        shift: draft,
      });
    }
    seen.set(key, draft);
  }

  for (const existing of existingShifts) {
    const key = `${existing.employee_id}|${existing.shift_date}|${normalizeTime(existing.start_time)}`;
    if (seen.has(key)) {
      const draft = seen.get(key);
      conflicts.push({
        type: CONFLICT_TYPES.DUPLICATE,
        severity: "error",
        employee_id: draft.employee_id,
        shift_date: draft.shift_date,
        message: "This shift is already in the roster",
        shift: draft,
      });
    }
  }

  /* --- overlapping shifts ------------------------------------------------ */
  const byEmployee = new Map();
  const push = (employeeId, shift, origin) => {
    if (!byEmployee.has(employeeId)) byEmployee.set(employeeId, []);
    byEmployee.get(employeeId).push({ shift, origin });
  };

  for (const draft of drafts) push(draft.employee_id, draft, "plan");
  for (const existing of existingShifts) push(existing.employee_id, existing, "roster");

  for (const [employeeId, entries] of byEmployee.entries()) {
    for (let i = 0; i < entries.length; i++) {
      for (let j = i + 1; j < entries.length; j++) {
        const a = entries[i];
        const b = entries[j];
        if (a.shift.shift_date !== b.shift.shift_date) continue;
        const wa = shiftWindow(a.shift, anchor);
        const wb = shiftWindow(b.shift, anchor);
        if (!wa || !wb) continue;
        if (wa.startAbs < wb.endAbs && wb.startAbs < wa.endAbs) {
          conflicts.push({
            type: CONFLICT_TYPES.OVERLAP,
            severity: "error",
            employee_id: employeeId,
            shift_date: a.shift.shift_date,
            message:
              a.origin === "plan" && b.origin === "plan"
                ? "Two shifts of the plan overlap"
                : "The shift overlaps an existing roster shift",
            shift: a.origin === "plan" ? a.shift : b.shift,
            conflicting_shift: a.origin === "plan" ? b.shift : a.shift,
          });
        }
      }
    }
  }

  /* --- max hours --------------------------------------------------------- */
  if (maxDailyMinutes || maxWeeklyMinutes) {
    const perEmployeeDay = new Map();
    const perEmployeeWeek = new Map();

    const accumulate = (shift) => {
      const window = shiftWindow(shift, anchor);
      if (!window) return;
      const dayKey = `${shift.employee_id}|${shift.shift_date}`;
      perEmployeeDay.set(dayKey, (perEmployeeDay.get(dayKey) || 0) + window.minutes);
      const weekKey = String(shift.employee_id);
      perEmployeeWeek.set(weekKey, (perEmployeeWeek.get(weekKey) || 0) + window.minutes);
    };

    for (const draft of drafts) accumulate(draft);
    for (const existing of existingShifts) accumulate(existing);

    const reported = new Set();
    for (const draft of drafts) {
      const dayKey = `${draft.employee_id}|${draft.shift_date}`;
      const dayMinutes = perEmployeeDay.get(dayKey) || 0;
      const weekMinutes = perEmployeeWeek.get(String(draft.employee_id)) || 0;

      if (maxDailyMinutes && dayMinutes > maxDailyMinutes && !reported.has(`D${dayKey}`)) {
        reported.add(`D${dayKey}`);
        conflicts.push({
          type: CONFLICT_TYPES.MAX_DAILY_HOURS,
          severity: "error",
          employee_id: draft.employee_id,
          shift_date: draft.shift_date,
          message: `The roster exceeds the maximum of ${maxDailyMinutes} minutes for that day`,
          minutes: dayMinutes,
          limit: maxDailyMinutes,
          shift: draft,
        });
      }
      if (maxWeeklyMinutes && weekMinutes > maxWeeklyMinutes && !reported.has(`W${draft.employee_id}`)) {
        reported.add(`W${draft.employee_id}`);
        conflicts.push({
          type: CONFLICT_TYPES.MAX_WEEKLY_HOURS,
          severity: "error",
          employee_id: draft.employee_id,
          shift_date: draft.shift_date,
          message: `The roster exceeds the maximum of ${maxWeeklyMinutes} minutes for that week`,
          minutes: weekMinutes,
          limit: maxWeeklyMinutes,
          shift: draft,
        });
      }
    }
  }

  return conflicts;
}

/**
 * Shift a roster by a number of days (used by the copy-week feature).
 *
 * @param {Array} shifts
 * @param {number} offsetDays
 * @returns {Array}
 */
function shiftDates(shifts = [], offsetDays = 0) {
  return shifts.map((shift) => ({
    ...shift,
    shift_date: addDays(shift.shift_date, offsetDays),
  }));
}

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
  SHIFT_STATUSES,
  CONFLICT_TYPES,
  // pure
  parseDate,
  formatDate,
  timeToMinutes,
  normalizeTime,
  daysBetween,
  addDays,
  startOfWeek,
  shiftWindow,
  isHolidayDate,
  expandWeekPlan,
  detectConflicts,
  shiftDates,
  // db
  listShiftTemplates,
  getShiftTemplate,
  createShiftTemplate,
  updateShiftTemplate,
  deleteShiftTemplate,
  listRoster,
  createWeekRoster,
  copyWeekRoster,
  updateShift,
  deleteShift,
  getRosterSettings,
};
