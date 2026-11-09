/**
 * Pure roster / conflict helpers (no DB access).
 * Extracted from ../schedule.service.js (facade) — see note there.
 */
const { AppError } = require("../../utils/errors");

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
module.exports = {
  SHIFT_STATUSES, CONFLICT_TYPES,
  parseDate, formatDate, timeToMinutes, normalizeTime, daysBetween, addDays,
  startOfWeek, shiftWindow, isHolidayDate, expandWeekPlan, detectConflicts, shiftDates,
};
