/**
 * Attendance.
 *
 * Everything about "how long was this person actually at work" lives in the
 * pure helpers at the top of this file. They take plain values and return
 * plain values, so the whole attendance rule book (late arrival, early
 * leave, night shifts crossing midnight, half days, holidays, absence) is unit
 * tested without a database.
 *
 * The DB layer below only reads and writes rows.
 */

const { AppError } = require("../utils/errors");
const crypto = require("crypto");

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

let _crypto = null;
function credentialCrypto() {
  if (!_crypto) _crypto = require("../utils/crypto");
  return _crypto;
}

/* ========================================================================== */
/* Constants                                                                  */
/* ========================================================================== */

const ATTENDANCE_STATUS = Object.freeze({
  PRESENT: "present",
  ABSENT: "absent",
  LATE: "late",
  HALF_DAY: "half_day",
  LEAVE: "leave",
  HOLIDAY: "holiday",
  WEEK_OFF: "week_off",
});

const ATTENDANCE_STATUSES = Object.freeze(Object.values(ATTENDANCE_STATUS));

const CLOCK_IN_METHOD = Object.freeze({
  APP: "app",
  QR: "qr",
  MANUAL: "manual",
  AUTO: "auto",
});

const CLOCK_IN_METHODS = Object.freeze(Object.values(CLOCK_IN_METHOD));

/** Statuses that mean "the employee was not on the floor". */
const NON_WORKING_STATUSES = Object.freeze([
  ATTENDANCE_STATUS.ABSENT,
  ATTENDANCE_STATUS.LEAVE,
  ATTENDANCE_STATUS.HOLIDAY,
  ATTENDANCE_STATUS.WEEK_OFF,
]);

/** Default tenant rules, used when the tenant has no `workforce_settings` row. */
const DEFAULT_SETTINGS = Object.freeze({
  default_grace_minutes: 10,
  default_break_minutes: 60,
  max_daily_minutes: 720,
  max_weekly_minutes: 3600,
  overtime_threshold_minutes: 480,
  weekly_working_days: 6,
});

/* ========================================================================== */
/* Pure helpers                                                               */
/* ========================================================================== */

/**
 * Parse a wall-clock value into a local `Date`.
 *
 * MySQL DATETIME columns come back as `YYYY-MM-DD HH:MM:SS` strings. Parsing
 * them by hand (instead of `new Date(string)`) keeps them in the server's
 * local timezone instead of silently shifting them to UTC.
 *
 * @param {Date|string|number|null|undefined} value
 * @returns {Date|null}
 */
function parseWallClock(value) {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : new Date(value.getTime());
  }
  if (typeof value === "number") {
    const fromNumber = new Date(value);
    return Number.isNaN(fromNumber.getTime()) ? null : fromNumber;
  }
  const raw = String(value).trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?/.exec(raw);
  if (match) {
    return new Date(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]),
      Number(match[4]),
      Number(match[5]),
      Number(match[6] || 0)
    );
  }
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Parse a `TIME` value into minutes since midnight.
 * @param {string|Date|null|undefined} value
 * @returns {number|null}
 */
function parseTimeOfDay(value) {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date) return value.getHours() * 60 + value.getMinutes();
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(value).trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || hours > 24 || minutes > 59) {
    return null;
  }
  return hours * 60 + minutes;
}

/**
 * `YYYY-MM-DD` of a wall-clock value.
 * @param {Date|string|null|undefined} value
 * @returns {string|null}
 */
function dateKey(value) {
  const date = parseWallClock(value);
  if (!date) return null;
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Parse `YYYY-MM-DD` into a local `Date` at midnight.
 * @param {string|null|undefined} value
 * @returns {Date|null}
 */
function parseDateKey(value) {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value).trim());
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 0, 0, 0, 0);
}

/**
 * The occurrence of `timeOfDay` on `shiftDate` that is closest to `reference`.
 *
 * This is what makes night shifts work: for a 22:00 → 06:00 roster the start
 * resolves to day D 22:00 and the end to day D+1 06:00, whichever side of
 * midnight the employee actually clocked in/out.
 *
 * @param {string} shiftDate `YYYY-MM-DD`
 * @param {string} timeOfDay `HH:MM` or `HH:MM:SS`
 * @param {Date|string|null} reference
 * @returns {Date|null}
 */
function resolveOccurrence(shiftDate, timeOfDay, reference = null) {
  const minutes = parseTimeOfDay(timeOfDay);
  const base = parseDateKey(shiftDate);
  if (minutes === null || !base) return null;

  const ref = parseWallClock(reference);
  let best = null;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const offset of [-1, 0, 1]) {
    const candidate = new Date(
      base.getFullYear(),
      base.getMonth(),
      base.getDate() + offset,
      Math.floor(minutes / 60),
      minutes % 60,
      0,
      0
    );
    const distance = ref
      ? Math.abs(candidate.getTime() - ref.getTime())
      : Math.abs(offset);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = candidate;
    }
  }
  return best;
}

/**
 * Duration of the scheduled window in minutes. Handles shifts that cross
 * midnight and 24 hour shifts.
 *
 * @param {Date|null} startAt
 * @param {Date|null} endAt
 * @param {number|null} startMinutes minutes since midnight of the start
 * @param {number|null} endMinutes minutes since midnight of the end
 * @returns {number}
 */
function scheduledWindowMinutes(startAt, endAt, startMinutes, endMinutes) {
  if (!startAt || !endAt) return 0;
  let minutes = Math.round((endAt.getTime() - startAt.getTime()) / 60000);
  if (minutes <= 0) minutes += 1440;
  if (minutes === 1440 && startMinutes !== null && endMinutes !== null && startMinutes === endMinutes) {
    return 1440;
  }
  return minutes;
}

/**
 * Compute every attendance metric of one day for one employee.
 *
 * This is the heart of the module and it is deliberately pure.
 *
 * @param {object} input
 * @param {string} [input.shiftDate]      `YYYY-MM-DD` the shift belongs to
 * @param {Date|string|null} [input.clockInAt]
 * @param {Date|string|null} [input.clockOutAt]
 * @param {number} [input.breakMinutes]
 * @param {string|null} [input.scheduledStart] `HH:MM` / `HH:MM:SS`
 * @param {string|null} [input.scheduledEnd]
 * @param {number} [input.graceMinutes]
 * @param {number|null} [input.overtimeThresholdMinutes]
 * @param {string|null} [input.statusOverride] leave | holiday | absent | week_off | half_day
 * @param {boolean} [input.isPublicHoliday]
 * @returns {{worked_minutes:number, break_minutes:number, overtime_minutes:number,
 *            late_minutes:number, early_leave_minutes:number, scheduled_minutes:number,
 *            status:string}}
 */
function computeAttendanceMetrics(input = {}) {
  const {
    shiftDate = null,
    clockInAt = null,
    clockOutAt = null,
    breakMinutes = 0,
    scheduledStart = null,
    scheduledEnd = null,
    graceMinutes = 0,
    overtimeThresholdMinutes = null,
    statusOverride = null,
    isPublicHoliday = false,
  } = input;

  const grace = Math.max(0, Math.round(Number(graceMinutes) || 0));
  const breaks = Math.max(0, Math.round(Number(breakMinutes) || 0));
  const inAt = parseWallClock(clockInAt);
  const outAt = parseWallClock(clockOutAt);

  const startMinutes = parseTimeOfDay(scheduledStart);
  const endMinutes = parseTimeOfDay(scheduledEnd);

  let scheduledStartAt = null;
  let scheduledEndAt = null;
  if (shiftDate && startMinutes !== null) {
    scheduledStartAt = resolveOccurrence(shiftDate, scheduledStart, inAt);
    if (endMinutes !== null) {
      scheduledEndAt = resolveOccurrence(shiftDate, scheduledEnd, scheduledStartAt);
    }
  }
  const scheduledMinutes = scheduledWindowMinutes(
    scheduledStartAt,
    scheduledEndAt,
    startMinutes,
    endMinutes
  );

  /* Late arrival: minutes after the scheduled start, minus the grace period. */
  let lateMinutes = 0;
  if (scheduledStartAt && inAt) {
    const delta = Math.round((inAt.getTime() - scheduledStartAt.getTime()) / 60000);
    lateMinutes = Math.max(0, delta - grace);
  }

  /* Early leave: minutes before the scheduled end. */
  let earlyLeaveMinutes = 0;
  if (scheduledEndAt && outAt) {
    const delta = Math.round((scheduledEndAt.getTime() - outAt.getTime()) / 60000);
    earlyLeaveMinutes = Math.max(0, delta);
  }

  /* Worked minutes: the span on the floor minus the breaks taken. */
  let workedMinutes = 0;
  if (inAt && outAt) {
    const span = Math.round((outAt.getTime() - inAt.getTime()) / 60000);
    workedMinutes = Math.max(0, span - breaks);
  }

  /* Overtime: everything beyond the threshold (the roster length by default). */
  const threshold = Number.isFinite(Number(overtimeThresholdMinutes)) && Number(overtimeThresholdMinutes) > 0
    ? Math.round(Number(overtimeThresholdMinutes))
    : scheduledMinutes > 0
      ? scheduledMinutes
      : null;
  const overtimeMinutes = threshold === null ? 0 : Math.max(0, workedMinutes - threshold);

  /* Status. */
  const override = statusOverride ? String(statusOverride).toLowerCase() : null;
  let status;
  if (override && NON_WORKING_STATUSES.includes(override)) {
    status = override;
  } else if (override === ATTENDANCE_STATUS.HALF_DAY) {
    status = ATTENDANCE_STATUS.HALF_DAY;
  } else if (!inAt) {
    status = isPublicHoliday ? ATTENDANCE_STATUS.HOLIDAY : ATTENDANCE_STATUS.ABSENT;
  } else if (lateMinutes > 0) {
    status = ATTENDANCE_STATUS.LATE;
  } else {
    status = ATTENDANCE_STATUS.PRESENT;
  }

  if (NON_WORKING_STATUSES.includes(status)) {
    return {
      worked_minutes: 0,
      break_minutes: breaks,
      overtime_minutes: 0,
      late_minutes: 0,
      early_leave_minutes: 0,
      scheduled_minutes: scheduledMinutes,
      status,
    };
  }

  return {
    worked_minutes: workedMinutes,
    break_minutes: breaks,
    overtime_minutes: overtimeMinutes,
    late_minutes: lateMinutes,
    early_leave_minutes: earlyLeaveMinutes,
    scheduled_minutes: scheduledMinutes,
    status,
  };
}

/**
 * Resolve the overtime threshold of a tenant: an explicit setting wins over
 * the length of the roster.
 *
 * @param {object} settings tenant workforce settings
 * @param {number} scheduledMinutes
 * @returns {number|null}
 */
function resolveOvertimeThreshold(settings = {}, scheduledMinutes = 0) {
  const configured = Number(settings.overtime_threshold_minutes);
  if (Number.isFinite(configured) && configured > 0) return Math.round(configured);
  if (scheduledMinutes > 0) return scheduledMinutes;
  return null;
}

/* ========================================================================== */
/* Venue clock-in QR                                                          */
/* ========================================================================== */

const QR_PAYLOAD_VERSION = 1;

/**
 * Base64url encode a UTF-8 string.
 * @param {string} text
 * @returns {string}
 */
function base64UrlEncode(text) {
  return Buffer.from(String(text), "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/**
 * Base64url decode into a UTF-8 string.
 * @param {string} text
 * @returns {string}
 */
function base64UrlDecode(text) {
  const padded = String(text).replace(/-/g, "+").replace(/_/g, "/");
  const padding = padded.length % 4 === 0 ? "" : "=".repeat(4 - (padded.length % 4));
  return Buffer.from(padded + padding, "base64").toString("utf8");
}

/**
 * HMAC-SHA256 signature of a payload body.
 * @param {string} secret
 * @param {string} body
 * @returns {string} base64url
 */
function signQrBody(secret, body) {
  return crypto.createHmac("sha256", String(secret)).update(String(body)).digest("base64url");
}

/**
 * Build the signed payload of a venue clock-in QR code.
 *
 * The payload is `base64url(json).base64url(hmac)`; the HMAC key is the venue
 * secret, which never leaves the server.
 *
 * @param {object} input
 * @param {string} input.secret
 * @param {number} input.tenantId
 * @param {number} input.secretId
 * @param {number} [input.ttlSeconds] validity of the payload (default 10 minutes)
 * @param {number} [input.nowMs]
 * @returns {{payload: string, body: string, expiresAt: number}}
 */
function buildQrPayload(input = {}) {
  const { secret, tenantId, secretId, ttlSeconds = 600, nowMs = Date.now() } = input;
  if (!secret) throw AppError.badRequest("QR_SECRET_MISSING", "A venue secret is required");
  if (!Number.isFinite(Number(tenantId)) || !Number.isFinite(Number(secretId))) {
    throw AppError.badRequest("QR_PAYLOAD_INVALID", "tenantId and secretId are required");
  }
  const issuedAt = Math.floor(nowMs / 1000);
  const expiresAt = issuedAt + Math.max(30, Math.round(ttlSeconds));
  const claims = {
    v: QR_PAYLOAD_VERSION,
    tid: Number(tenantId),
    sid: Number(secretId),
    iat: issuedAt,
    exp: expiresAt,
    nonce: crypto.randomBytes(9).toString("hex"),
  };
  const body = base64UrlEncode(JSON.stringify(claims));
  const signature = signQrBody(secret, body);
  return { payload: `${body}.${signature}`, body, claims, expiresAt };
}

/**
 * Verify a signed venue clock-in payload.
 *
 * @param {object} input
 * @param {string} input.payload      the scanned `body.signature` string
 * @param {string} input.secret       the raw venue secret
 * @param {number} input.tenantId
 * @param {number} [input.nowMs]
 * @returns {{valid: boolean, reason?: string, claims?: object}}
 */
function verifyQrPayload(input = {}) {
  const { payload, secret, tenantId, nowMs = Date.now() } = input;
  if (!payload || !secret) {
    return { valid: false, reason: "QR_PAYLOAD_MISSING" };
  }
  const parts = String(payload).trim().split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { valid: false, reason: "QR_PAYLOAD_MALFORMED" };
  }
  const [body, signature] = parts;
  const expected = signQrBody(secret, body);
  const given = Buffer.from(String(signature));
  const want = Buffer.from(expected);
  if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) {
    return { valid: false, reason: "QR_SIGNATURE_INVALID" };
  }
  let claims;
  try {
    claims = JSON.parse(base64UrlDecode(body));
  } catch (error) {
    return { valid: false, reason: "QR_PAYLOAD_MALFORMED" };
  }
  if (!claims || claims.v !== QR_PAYLOAD_VERSION) {
    return { valid: false, reason: "QR_PAYLOAD_VERSION" };
  }
  if (Number(claims.tid) !== Number(tenantId)) {
    return { valid: false, reason: "QR_TENANT_MISMATCH" };
  }
  const nowSeconds = Math.floor(nowMs / 1000);
  if (!Number.isFinite(Number(claims.exp)) || Number(claims.exp) < nowSeconds) {
    return { valid: false, reason: "QR_PAYLOAD_EXPIRED" };
  }
  if (Number.isFinite(Number(claims.iat)) && Number(claims.iat) > nowSeconds + 60) {
    return { valid: false, reason: "QR_PAYLOAD_NOT_YET_VALID" };
  }
  return { valid: true, claims };
}

/**
 * A human readable explanation for every QR failure reason.
 */
const QR_REASON_MESSAGES = Object.freeze({
  QR_PAYLOAD_MISSING: "The QR code could not be read",
  QR_PAYLOAD_MALFORMED: "The QR code could not be read",
  QR_SIGNATURE_INVALID: "The QR code is not valid for this venue",
  QR_PAYLOAD_VERSION: "The QR code format is not supported",
  QR_TENANT_MISMATCH: "The QR code belongs to another venue",
  QR_PAYLOAD_EXPIRED: "The QR code has expired — please refresh it",
  QR_PAYLOAD_NOT_YET_VALID: "The QR code is not valid yet",
});

/* ========================================================================== */
/* DB helpers                                                                 */
/* ========================================================================== */

/**
 * The workforce rules of a tenant (with the defaults applied).
 * @param {number} tenantId
 * @returns {Promise<object>}
 */
async function getSettings(tenantId) {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT * FROM workforce_settings WHERE tenant_id = ? LIMIT 1`,
    [tenantId]
  );
  return { ...DEFAULT_SETTINGS, ...(row || {}) };
}

/**
 * The roster of one employee on one date.
 * @param {number} tenantId
 * @param {number} employeeId
 * @param {string} date `YYYY-MM-DD`
 * @returns {Promise<object|null>}
 */
async function getRosterForDate(tenantId, employeeId, date) {
  const { queryOne } = db();
  return queryOne(
    `SELECT es.id, es.start_time, es.end_time, es.break_minutes, es.outlet_id, es.role, es.status
       FROM employee_shifts es
      WHERE es.tenant_id = ? AND es.employee_id = ? AND es.shift_date = ?
      ORDER BY es.start_time ASC
      LIMIT 1`,
    [tenantId, employeeId, date]
  );
}

/**
 * Shape an attendance row for the API.
 * @param {object} row
 */
function shapeAttendance(row) {
  if (!row) return null;
  return {
    ...row,
    worked_minutes: Number(row.worked_minutes || 0),
    break_minutes: Number(row.break_minutes || 0),
    overtime_minutes: Number(row.overtime_minutes || 0),
    late_minutes: Number(row.late_minutes || 0),
    early_leave_minutes: Number(row.early_leave_minutes || 0),
    is_open: !row.clock_out_at,
  };
}

/**
 * Build the WHERE clause of the attendance list.
 * @param {object} filters
 */
function buildAttendanceFilters(filters = {}) {
  const where = ["a.tenant_id = ?"];
  const params = [filters.tenantId];
  if (filters.from) {
    where.push("a.attendance_date >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    where.push("a.attendance_date <= ?");
    params.push(filters.to);
  }
  if (filters.employee_id) {
    where.push("a.employee_id = ?");
    params.push(filters.employee_id);
  }
  if (filters.outlet_id) {
    where.push("a.outlet_id = ?");
    params.push(filters.outlet_id);
  }
  if (filters.status) {
    where.push("a.status = ?");
    params.push(filters.status);
  }
  return { where, params };
}

/* ========================================================================== */
/* Reads                                                                       */
/* ========================================================================== */

/**
 * List the attendance entries of a tenant.
 * @param {number} tenantId
 * @param {object} filters { from, to, employee_id, outlet_id, status, page, perPage }
 */
async function listAttendance(tenantId, filters = {}) {
  const { query } = db();
  const page = Math.max(1, Number(filters.page) || 1);
  const perPage = Math.min(200, Math.max(1, Number(filters.perPage) || 50));
  const { where, params } = buildAttendanceFilters({ ...filters, tenantId });

  const rows = await query(
    `SELECT a.*, e.full_name AS employee_name, e.employee_code, e.username AS employee_username,
            d.name AS department_name
       FROM attendance_entries a
       JOIN employees e ON e.id = a.employee_id AND e.tenant_id = a.tenant_id
       LEFT JOIN departments d ON d.id = e.department_id AND d.tenant_id = a.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY a.attendance_date DESC, a.id DESC
      LIMIT ? OFFSET ?`,
    [...params, perPage, (page - 1) * perPage]
  );

  const countRows = await query(
    `SELECT COUNT(*) AS total FROM attendance_entries a WHERE ${where.join(" AND ")}`,
    params
  );

  return {
    rows: rows.map(shapeAttendance),
    pagination: {
      page,
      perPage,
      total: Number(countRows[0]?.total || 0),
      pages: Math.ceil(Number(countRows[0]?.total || 0) / perPage),
    },
  };
}

/**
 * One attendance entry with its breaks.
 * @param {number} tenantId
 * @param {number} entryId
 */
async function getAttendanceEntry(tenantId, entryId) {
  const { query, queryOne } = db();
  const row = await queryOne(
    `SELECT a.*, e.full_name AS employee_name, e.employee_code
       FROM attendance_entries a
       JOIN employees e ON e.id = a.employee_id AND e.tenant_id = a.tenant_id
      WHERE a.id = ? AND a.tenant_id = ?
      LIMIT 1`,
    [entryId, tenantId]
  );
  if (!row) throw AppError.notFound("ATTENDANCE_NOT_FOUND", "Attendance entry not found");
  const breaks = await query(
    `SELECT * FROM attendance_breaks WHERE attendance_entry_id = ? AND tenant_id = ? ORDER BY id ASC`,
    [entryId, tenantId]
  );
  const adjustments = await query(
    `SELECT * FROM attendance_adjustments WHERE attendance_entry_id = ? AND tenant_id = ? ORDER BY id ASC`,
    [entryId, tenantId]
  );
  return { ...shapeAttendance(row), breaks, adjustments };
}

/**
 * Attendance summary of a period: counts by status, worked minutes, overtime.
 * @param {number} tenantId
 * @param {object} filters { from, to, outlet_id }
 */
async function attendanceSummary(tenantId, filters = {}) {
  const { query } = db();
  const { where, params } = buildAttendanceFilters({ ...filters, tenantId });

  const rows = await query(
    `SELECT a.status,
            COUNT(*) AS entries,
            COALESCE(SUM(a.worked_minutes), 0) AS worked_minutes,
            COALESCE(SUM(a.overtime_minutes), 0) AS overtime_minutes,
            COALESCE(SUM(a.late_minutes), 0) AS late_minutes,
            COALESCE(SUM(a.early_leave_minutes), 0) AS early_leave_minutes
       FROM attendance_entries a
      WHERE ${where.join(" AND ")}
      GROUP BY a.status`,
    params
  );

  const summary = {
    total_entries: 0,
    worked_minutes: 0,
    overtime_minutes: 0,
    late_minutes: 0,
    early_leave_minutes: 0,
    by_status: {},
  };

  for (const row of rows) {
    const status = String(row.status);
    summary.by_status[status] = {
      entries: Number(row.entries || 0),
      worked_minutes: Number(row.worked_minutes || 0),
      overtime_minutes: Number(row.overtime_minutes || 0),
      late_minutes: Number(row.late_minutes || 0),
      early_leave_minutes: Number(row.early_leave_minutes || 0),
    };
    summary.total_entries += Number(row.entries || 0);
    summary.worked_minutes += Number(row.worked_minutes || 0);
    summary.overtime_minutes += Number(row.overtime_minutes || 0);
    summary.late_minutes += Number(row.late_minutes || 0);
    summary.early_leave_minutes += Number(row.early_leave_minutes || 0);
  }

  summary.late_days = summary.by_status.late ? summary.by_status.late.entries : 0;
  summary.absent_days = summary.by_status.absent ? summary.by_status.absent.entries : 0;
  summary.leave_days = summary.by_status.leave ? summary.by_status.leave.entries : 0;
  summary.holiday_days = summary.by_status.holiday ? summary.by_status.holiday.entries : 0;

  return summary;
}

/**
 * A legal style timesheet: one row per employee per day.
 * @param {number} tenantId
 * @param {object} filters { from, to, employee_id }
 */
async function timesheetRows(tenantId, filters = {}) {
  const { query } = db();
  const { where, params } = buildAttendanceFilters({ ...filters, tenantId });

  const rows = await query(
    `SELECT a.attendance_date, a.employee_id, e.full_name AS employee_name,
            e.employee_code, d.name AS department_name,
            a.clock_in_at, a.clock_out_at, a.break_minutes, a.worked_minutes,
            a.overtime_minutes, a.late_minutes, a.early_leave_minutes, a.status,
            a.scheduled_start, a.scheduled_end, a.clock_in_method
       FROM attendance_entries a
       JOIN employees e ON e.id = a.employee_id AND e.tenant_id = a.tenant_id
       LEFT JOIN departments d ON d.id = e.department_id AND d.tenant_id = a.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY e.full_name ASC, a.attendance_date ASC`,
    params
  );

  return rows.map((row) => ({
    date: row.attendance_date,
    employee_id: row.employee_id,
    employee_name: row.employee_name,
    employee_code: row.employee_code || "",
    department: row.department_name || "",
    scheduled_start: row.scheduled_start || "",
    scheduled_end: row.scheduled_end || "",
    clock_in: row.clock_in_at || "",
    clock_out: row.clock_out_at || "",
    break_minutes: Number(row.break_minutes || 0),
    worked_minutes: Number(row.worked_minutes || 0),
    net_hours: Number(((Number(row.worked_minutes || 0)) / 60).toFixed(2)),
    overtime_minutes: Number(row.overtime_minutes || 0),
    late_minutes: Number(row.late_minutes || 0),
    early_leave_minutes: Number(row.early_leave_minutes || 0),
    status: row.status,
    clock_in_method: row.clock_in_method,
  }));
}

/* ========================================================================== */
/* Writes                                                                      */
/* ========================================================================== */

/**
 * Recompute and store the metrics of an attendance entry.
 * @param {import('mysql2/promise').PoolConnection} conn
 * @param {number} tenantId
 * @param {object} entry { id, employee_id, attendance_date, clock_in_at, clock_out_at, break_minutes }
 * @param {object} settings tenant workforce settings
 * @param {object} [options] { statusOverride, isPublicHoliday }
 */
async function recomputeEntry(conn, tenantId, entry, settings = {}, options = {}) {
  const roster = await conn.query(
    `SELECT start_time, end_time FROM employee_shifts
      WHERE tenant_id = ? AND employee_id = ? AND shift_date = ?
      ORDER BY start_time ASC LIMIT 1`,
    [tenantId, entry.employee_id, entry.attendance_date]
  );
  const scheduled = roster[0] && roster[0][0] ? roster[0][0] : null;

  const metrics = computeAttendanceMetrics({
    shiftDate: entry.attendance_date,
    clockInAt: entry.clock_in_at,
    clockOutAt: entry.clock_out_at,
    breakMinutes: entry.break_minutes,
    scheduledStart: scheduled ? scheduled.start_time : null,
    scheduledEnd: scheduled ? scheduled.end_time : null,
    graceMinutes: settings.default_grace_minutes,
    overtimeThresholdMinutes: options.overtimeThresholdMinutes ?? settings.overtime_threshold_minutes,
    statusOverride: options.statusOverride || null,
    isPublicHoliday: !!options.isPublicHoliday,
  });

  await conn.query(
    `UPDATE attendance_entries
        SET worked_minutes = ?, break_minutes = ?, overtime_minutes = ?, late_minutes = ?,
            early_leave_minutes = ?, status = ?,
            scheduled_start = COALESCE(scheduled_start, ?),
            scheduled_end = COALESCE(scheduled_end, ?)
      WHERE id = ? AND tenant_id = ?`,
    [
      metrics.worked_minutes,
      metrics.break_minutes,
      metrics.overtime_minutes,
      metrics.late_minutes,
      metrics.early_leave_minutes,
      metrics.status,
      scheduled ? scheduled.start_time : null,
      scheduled ? scheduled.end_time : null,
      entry.id,
      tenantId,
    ]
  );

  return metrics;
}

/**
 * Clock an employee in.
 *
 * @param {number} tenantId
 * @param {object} payload { employee_id, date, outlet_id, method, notes, ip }
 * @param {object} ctx { username, role }
 */
async function clockIn(tenantId, payload = {}, ctx = {}) {
  const { withTransaction, queryOne } = db();
  const {
    employee_id = null,
    date = null,
    outlet_id = null,
    method = CLOCK_IN_METHOD.APP,
    notes = null,
    ip = null,
  } = payload;

  const settings = await getSettings(tenantId);
  const employee = await resolveEmployee(tenantId, employee_id, ctx);
  const attendanceDate = date || dateKey(new Date());
  const isToday = attendanceDate === dateKey(new Date());
  const roster = await getRosterForDate(tenantId, employee.id, attendanceDate);
  const clockInAt = isToday
    ? nowTimestamp()
    : backdatedTimestamp(
        attendanceDate,
        roster && roster.start_time ? roster.start_time : "00:00:00"
      );

  const result = await withTransaction(async (conn) => {
    const existing = await conn.query(
      `SELECT * FROM attendance_entries WHERE tenant_id = ? AND employee_id = ? AND attendance_date = ? FOR UPDATE`,
      [tenantId, employee.id, attendanceDate]
    );
    const row = existing[0] && existing[0][0];
    if (row && row.clock_in_at && !row.clock_out_at) {
      throw AppError.conflict(
        "ALREADY_CLOCKED_IN",
        "This employee is already clocked in for that day"
      );
    }

    let entryId;
    if (row) {
      entryId = row.id;
      await conn.query(
        `UPDATE attendance_entries
            SET clock_in_at = ?, clock_out_at = NULL, clock_in_method = ?, clock_in_ip = ?,
                notes = COALESCE(?, notes), outlet_id = COALESCE(?, outlet_id)
          WHERE id = ? AND tenant_id = ?`,
        [clockInAt, method, ip, notes, outlet_id, entryId, tenantId]
      );
    } else {
      const [insert] = await conn.query(
        `INSERT INTO attendance_entries
           (tenant_id, employee_id, outlet_id, attendance_date, clock_in_at, clock_in_method,
            clock_in_ip, notes, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'present')`,
        [tenantId, employee.id, outlet_id, attendanceDate, clockInAt, method, ip, notes]
      );
      entryId = insert.insertId;
    }

    const metrics = await recomputeEntry(
      conn,
      tenantId,
      { id: entryId, employee_id: employee.id, attendance_date: attendanceDate, clock_in_at: clockInAt, clock_out_at: null, break_minutes: 0 },
      settings
    );

    const [rows] = await conn.query(
      `SELECT * FROM attendance_entries WHERE id = ? AND tenant_id = ?`,
      [entryId, tenantId]
    );
    return { entry: rows[0], metrics };
  });

  await auditSafe({
    action: audit().ACTIONS.CREATE,
    entity: "attendance",
    entity_id: result.entry.id,
    summary: `Clock in for employee #${employee.id}`,
    after: { status: result.entry.status, method },
  }, { tenant_id: tenantId, username: ctx.username, role: ctx.role, ip });

  events().emit("attendance.clocked_in", {
    tenant_id: tenantId,
    employee_id: employee.id,
    attendance_entry_id: result.entry.id,
    method,
  });

  return shapeAttendance(result.entry);
}

/**
 * Clock an employee out.
 *
 * @param {number} tenantId
 * @param {object} payload { employee_id, date, notes }
 * @param {object} ctx
 */
async function clockOut(tenantId, payload = {}, ctx = {}) {
  const { withTransaction, queryOne } = db();
  const { employee_id = null, date = null, notes = null } = payload;

  const settings = await getSettings(tenantId);
  const employee = await resolveEmployee(tenantId, employee_id, ctx);
  const attendanceDate = date || dateKey(new Date());
  const isToday = attendanceDate === dateKey(new Date());
  const roster = await getRosterForDate(tenantId, employee.id, attendanceDate);
  const startMinutes = parseTimeOfDay(roster ? roster.start_time : null);
  const endMinutes = parseTimeOfDay(roster ? roster.end_time : null);
  const endsNextDay =
    startMinutes !== null && endMinutes !== null && endMinutes <= startMinutes;
  const clockOutAt = isToday
    ? nowTimestamp()
    : backdatedTimestamp(
        attendanceDate,
        roster && roster.end_time ? roster.end_time : "00:00:00",
        endsNextDay
      );

  const result = await withTransaction(async (conn) => {
    const rows = await conn.query(
      `SELECT * FROM attendance_entries
        WHERE tenant_id = ? AND employee_id = ? AND attendance_date = ? FOR UPDATE`,
      [tenantId, employee.id, attendanceDate]
    );
    const row = rows[0] && rows[0][0];
    if (!row) {
      throw AppError.notFound("ATTENDANCE_NOT_FOUND", "No attendance entry for that day");
    }
    if (!row.clock_in_at) {
      throw AppError.conflict("NOT_CLOCKED_IN", "This employee has not clocked in");
    }
    if (row.clock_out_at) {
      throw AppError.conflict("ALREADY_CLOCKED_OUT", "This employee is already clocked out");
    }

    await conn.query(
      `UPDATE attendance_entries SET clock_out_at = ?, notes = COALESCE(?, notes) WHERE id = ? AND tenant_id = ?`,
      [clockOutAt, notes, row.id, tenantId]
    );

    const [updated] = await conn.query(
      `SELECT * FROM attendance_entries WHERE id = ? AND tenant_id = ?`,
      [row.id, tenantId]
    );
    const metrics = await recomputeEntry(
      conn,
      tenantId,
      { ...updated[0], break_minutes: Number(updated[0].break_minutes || 0) },
      settings
    );

    return { entry: updated[0], metrics };
  });

  await auditSafe({
    action: audit().ACTIONS.UPDATE,
    entity: "attendance",
    entity_id: result.entry.id,
    summary: `Clock out for employee #${employee.id}`,
    after: { worked_minutes: result.metrics.worked_minutes },
  }, { tenant_id: tenantId, username: ctx.username, role: ctx.role });

  events().emit("attendance.clocked_out", {
    tenant_id: tenantId,
    employee_id: employee.id,
    attendance_entry_id: result.entry.id,
  });

  return shapeAttendance(result.entry);
}

/**
 * Start a break on an open attendance entry.
 *
 * @param {number} tenantId
 * @param {object} payload { employee_id, date, break_type }
 */
async function startBreak(tenantId, payload = {}, ctx = {}) {
  const { withTransaction, queryOne } = db();
  const { employee_id = null, date = null, break_type = "meal" } = payload;

  const employee = await resolveEmployee(tenantId, employee_id, ctx);
  const attendanceDate = date || dateKey(new Date());

  return withTransaction(async (conn) => {
    const rows = await conn.query(
      `SELECT * FROM attendance_entries
        WHERE tenant_id = ? AND employee_id = ? AND attendance_date = ? FOR UPDATE`,
      [tenantId, employee.id, attendanceDate]
    );
    const row = rows[0] && rows[0][0];
    if (!row) throw AppError.notFound("ATTENDANCE_NOT_FOUND", "No attendance entry for that day");
    if (!row.clock_in_at) throw AppError.conflict("NOT_CLOCKED_IN", "This employee has not clocked in");
    if (row.clock_out_at) throw AppError.conflict("ALREADY_CLOCKED_OUT", "This employee is already clocked out");

    const open = await conn.query(
      `SELECT id FROM attendance_breaks WHERE attendance_entry_id = ? AND tenant_id = ? AND break_end IS NULL LIMIT 1`,
      [row.id, tenantId]
    );
    if (open[0] && open[0].length) {
      throw AppError.conflict("BREAK_ALREADY_OPEN", "A break is already running");
    }

    const [insert] = await conn.query(
      `INSERT INTO attendance_breaks (attendance_entry_id, tenant_id, break_start, break_type)
       VALUES (?, ?, ?, ?)`,
      [row.id, tenantId, nowTimestamp(), break_type]
    );

    const [updated] = await conn.query(
      `SELECT * FROM attendance_entries WHERE id = ? AND tenant_id = ?`,
      [row.id, tenantId]
    );
    return { break_id: insert.insertId, entry: shapeAttendance(updated[0]) };
  });
}

/**
 * End the running break of an attendance entry and refresh the metrics.
 *
 * @param {number} tenantId
 * @param {object} payload { employee_id, date }
 */
async function endBreak(tenantId, payload = {}, ctx = {}) {
  const { withTransaction, queryOne } = db();
  const { employee_id = null, date = null } = payload;

  const settings = await getSettings(tenantId);
  const employee = await resolveEmployee(tenantId, employee_id, ctx);
  const attendanceDate = date || dateKey(new Date());

  return withTransaction(async (conn) => {
    const rows = await conn.query(
      `SELECT * FROM attendance_entries
        WHERE tenant_id = ? AND employee_id = ? AND attendance_date = ? FOR UPDATE`,
      [tenantId, employee.id, attendanceDate]
    );
    const row = rows[0] && rows[0][0];
    if (!row) throw AppError.notFound("ATTENDANCE_NOT_FOUND", "No attendance entry for that day");

    const openRows = await conn.query(
      `SELECT * FROM attendance_breaks
        WHERE attendance_entry_id = ? AND tenant_id = ? AND break_end IS NULL
        ORDER BY id DESC LIMIT 1 FOR UPDATE`,
      [row.id, tenantId]
    );
    const openBreak = openRows[0] && openRows[0][0];
    if (!openBreak) throw AppError.conflict("NO_OPEN_BREAK", "There is no running break");

    await conn.query(
      `UPDATE attendance_breaks SET break_end = ? WHERE id = ? AND tenant_id = ?`,
      [nowTimestamp(), openBreak.id, tenantId]
    );

    const breakRows = await conn.query(
      `SELECT break_start, break_end FROM attendance_breaks
        WHERE attendance_entry_id = ? AND tenant_id = ? AND break_end IS NOT NULL`,
      [row.id, tenantId]
    );
    const breakMinutes = (breakRows[0] || []).reduce((total, brk) => {
      const start = parseWallClock(brk.break_start);
      const end = parseWallClock(brk.break_end);
      if (!start || !end) return total;
      return total + Math.max(0, Math.round((end.getTime() - start.getTime()) / 60000));
    }, 0);

    await conn.query(
      `UPDATE attendance_entries SET break_minutes = ? WHERE id = ? AND tenant_id = ?`,
      [breakMinutes, row.id, tenantId]
    );

    const [updated] = await conn.query(
      `SELECT * FROM attendance_entries WHERE id = ? AND tenant_id = ?`,
      [row.id, tenantId]
    );
    const metrics = await recomputeEntry(
      conn,
      tenantId,
      { ...updated[0], break_minutes: breakMinutes },
      settings
    );
    return { entry: shapeAttendance(updated[0]), break_minutes: breakMinutes, metrics };
  });
}

/**
 * Clock in a whole team in one go.
 *
 * @param {number} tenantId
 * @param {object} payload { employee_ids, date, outlet_id, method }
 * @param {object} ctx
 */
async function bulkClockIn(tenantId, payload = {}, ctx = {}) {
  const employeeIds = Array.isArray(payload.employee_ids) ? payload.employee_ids.map(Number) : [];
  if (!employeeIds.length) {
    throw AppError.badRequest("VALIDATION_ERROR", "At least one employee is required");
  }

  const clocked = [];
  const skipped = [];

  for (const employeeId of employeeIds) {
    try {
      const entry = await clockIn(
        tenantId,
        {
          employee_id: employeeId,
          date: payload.date || null,
          outlet_id: payload.outlet_id || null,
          method: payload.method || CLOCK_IN_METHOD.APP,
          notes: payload.notes || null,
          ip: payload.ip || null,
        },
        ctx
      );
      clocked.push(entry);
    } catch (error) {
      skipped.push({
        employee_id: employeeId,
        reason: error.code || "CLOCK_IN_FAILED",
        message: error.message,
      });
    }
  }

  events().emit("attendance.bulk_clock_in", {
    tenant_id: tenantId,
    clocked_in: clocked.length,
    skipped: skipped.length,
  });

  return { clocked_in: clocked, skipped };
}

/**
 * Manually correct an attendance entry. Every changed field is written to the
 * `attendance_adjustments` trail and to the audit log.
 *
 * @param {number} tenantId
 * @param {number} entryId
 * @param {object} payload { clock_in_at, clock_out_at, break_minutes, status, reason }
 * @param {object} ctx
 */
async function correctAttendance(tenantId, entryId, payload = {}, ctx = {}) {
  const { withTransaction, queryOne } = db();
  const {
    clock_in_at = undefined,
    clock_out_at = undefined,
    break_minutes = undefined,
    status = undefined,
    reason = null,
  } = payload;

  if (!reason || String(reason).trim().length < 3) {
    throw AppError.badRequest("REASON_REQUIRED", "A reason is required for a manual correction");
  }

  const settings = await getSettings(tenantId);

  const result = await withTransaction(async (conn) => {
    const rows = await conn.query(
      `SELECT * FROM attendance_entries WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [entryId, tenantId]
    );
    const entry = rows[0] && rows[0][0];
    if (!entry) throw AppError.notFound("ATTENDANCE_NOT_FOUND", "Attendance entry not found");

    const changes = [];
    const push = (field, oldValue, newValue) => {
      if (oldValue === newValue) return;
      changes.push({ field, oldValue, newValue });
    };

    const newIn = clock_in_at === undefined ? entry.clock_in_at : clock_in_at;
    const newOut = clock_out_at === undefined ? entry.clock_out_at : clock_out_at;
    const newBreak = break_minutes === undefined ? entry.break_minutes : Math.max(0, Number(break_minutes) || 0);

    push("clock_in_at", entry.clock_in_at, newIn);
    push("clock_out_at", entry.clock_out_at, newOut);
    push("break_minutes", Number(entry.break_minutes || 0), Number(newBreak || 0));

    await conn.query(
      `UPDATE attendance_entries
          SET clock_in_at = ?, clock_out_at = ?, break_minutes = ?, adjusted_by = ?
        WHERE id = ? AND tenant_id = ?`,
      [newIn, newOut, newBreak, ctx.username || null, entryId, tenantId]
    );

    for (const change of changes) {
      await conn.query(
        `INSERT INTO attendance_adjustments
           (tenant_id, attendance_entry_id, employee_id, field_name, old_value, new_value, reason, adjusted_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          tenantId,
          entryId,
          entry.employee_id,
          change.field,
          change.oldValue === null || change.oldValue === undefined ? null : String(change.oldValue),
          change.newValue === null || change.newValue === undefined ? null : String(change.newValue),
          reason,
          ctx.username || null,
        ]
      );
    }

    const [updated] = await conn.query(
      `SELECT * FROM attendance_entries WHERE id = ? AND tenant_id = ?`,
      [entryId, tenantId]
    );

    const metrics = await recomputeEntry(
      conn,
      tenantId,
      { ...updated[0], break_minutes: Number(updated[0].break_minutes || 0) },
      settings,
      { statusOverride: status || null }
    );

    if (status) {
      await conn.query(
        `UPDATE attendance_entries SET status = ? WHERE id = ? AND tenant_id = ?`,
        [status, entryId, tenantId]
      );
      await conn.query(
        `INSERT INTO attendance_adjustments
           (tenant_id, attendance_entry_id, employee_id, field_name, old_value, new_value, reason, adjusted_by)
         VALUES (?, ?, ?, 'status', ?, ?, ?, ?)`,
        [tenantId, entryId, entry.employee_id, entry.status, status, reason, ctx.username || null]
      );
      changes.push({ field: "status", oldValue: entry.status, newValue: status });
    }

    const [finalRows] = await conn.query(
      `SELECT * FROM attendance_entries WHERE id = ? AND tenant_id = ?`,
      [entryId, tenantId]
    );

    return { entry: finalRows[0], changes, metrics };
  });

  await auditSafe({
    action: audit().ACTIONS.UPDATE,
    entity: "attendance",
    entity_id: entryId,
    summary: `Manual attendance correction: ${reason}`,
    before: Object.fromEntries(result.changes.map((c) => [c.field, c.oldValue])),
    after: Object.fromEntries(result.changes.map((c) => [c.field, c.newValue])),
    meta: { reason },
  }, { tenant_id: tenantId, username: ctx.username, role: ctx.role });

  events().emit("attendance.corrected", {
    tenant_id: tenantId,
    attendance_entry_id: entryId,
    fields: result.changes.map((c) => c.field),
  });

  return shapeAttendance(result.entry);
}

/* ========================================================================== */
/* Venue clock-in secrets                                                      */
/* ========================================================================== */

/**
 * Create (or rotate) the venue clock-in secret of a tenant.
 *
 * The raw secret is returned exactly once; only an encrypted copy and a hash
 * are persisted.
 *
 * @param {number} tenantId
 * @param {object} payload { outlet_id, label, ttl_seconds }
 * @param {object} ctx
 */
async function generateVenueSecret(tenantId, payload = {}, ctx = {}) {
  const { withTransaction } = db();
  const { outlet_id = null, label = null, ttl_seconds = 600 } = payload;

  const secret = crypto.randomBytes(32).toString("hex");
  const secretHash = crypto.createHash("sha256").update(secret).digest("hex");
  const encrypted = credentialCrypto().encrypt(secret);

  const result = await withTransaction(async (conn) => {
    const [insert] = await conn.query(
      `INSERT INTO venue_clockin_secrets
         (tenant_id, outlet_id, label, secret_encrypted, secret_hash, is_active, created_by, expires_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
      [
        tenantId,
        outlet_id,
        label,
        JSON.stringify(encrypted),
        secretHash,
        ctx.username || null,
        ttl_seconds ? new Date(Date.now() + Number(ttl_seconds) * 1000) : null,
      ]
    );
    const [rows] = await conn.query(
      `SELECT * FROM venue_clockin_secrets WHERE id = ? AND tenant_id = ?`,
      [insert.insertId, tenantId]
    );
    return rows[0];
  });

  const signed = buildQrPayload({
    secret,
    tenantId,
    secretId: result.id,
    ttlSeconds: ttl_seconds,
  });

  await auditSafe({
    action: audit().ACTIONS.SECURITY,
    entity: "venue_clockin_secret",
    entity_id: result.id,
    summary: "Venue clock-in secret generated",
  }, { tenant_id: tenantId, username: ctx.username, role: ctx.role });

  return {
    id: result.id,
    outlet_id: result.outlet_id,
    label: result.label,
    is_active: !!result.is_active,
    created_at: result.created_at,
    payload: signed.payload,
    expires_at: signed.expiresAt,
  };
}

/**
 * The venue clock-in secrets of a tenant (without the secret material).
 * @param {number} tenantId
 */
async function listVenueSecrets(tenantId) {
  const { query } = db();
  const rows = await query(
    `SELECT id, tenant_id, outlet_id, label, is_active, created_by, revoked_at, expires_at, created_at
       FROM venue_clockin_secrets WHERE tenant_id = ? ORDER BY id DESC LIMIT 200`,
    [tenantId]
  );
  return rows.map((row) => ({ ...row, is_active: !!row.is_active }));
}

/**
 * Revoke a venue clock-in secret.
 * @param {number} tenantId
 * @param {number} secretId
 * @param {object} ctx
 */
async function revokeVenueSecret(tenantId, secretId, ctx = {}) {
  const { withTransaction } = db();

  const result = await withTransaction(async (conn) => {
    const rows = await conn.query(
      `SELECT * FROM venue_clockin_secrets WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [secretId, tenantId]
    );
    const row = rows[0] && rows[0][0];
    if (!row) throw AppError.notFound("VENUE_SECRET_NOT_FOUND", "Venue secret not found");
    if (!row.is_active) {
      throw AppError.conflict("VENUE_SECRET_ALREADY_REVOKED", "This secret is already revoked");
    }
    await conn.query(
      `UPDATE venue_clockin_secrets SET is_active = 0, revoked_at = NOW() WHERE id = ? AND tenant_id = ?`,
      [secretId, tenantId]
    );
    const [updated] = await conn.query(
      `SELECT id, outlet_id, label, is_active, revoked_at FROM venue_clockin_secrets WHERE id = ? AND tenant_id = ?`,
      [secretId, tenantId]
    );
    return updated[0];
  });

  await auditSafe({
    action: audit().ACTIONS.SECURITY,
    entity: "venue_clockin_secret",
    entity_id: secretId,
    summary: "Venue clock-in secret revoked",
  }, { tenant_id: tenantId, username: ctx.username, role: ctx.role });

  return { ...result, is_active: false };
}

/**
 * Clock in with a scanned venue QR code.
 *
 * The signed payload proves the staff member is physically at the venue; no
 * registered device is required.
 *
 * @param {number} tenantId
 * @param {object} payload { qr_payload, employee_id, outlet_id }
 * @param {object} ctx
 */
async function clockInWithQr(tenantId, payload = {}, ctx = {}) {
  const { queryOne } = db();
  const { qr_payload: qrPayload, employee_id = null, outlet_id = null } = payload;

  if (!qrPayload) {
    throw AppError.badRequest("QR_PAYLOAD_MISSING", "The QR code could not be read");
  }

  const parts = String(qrPayload).trim().split(".");
  if (parts.length !== 2) {
    throw AppError.badRequest("QR_PAYLOAD_MALFORMED", "The QR code could not be read");
  }

  let claims;
  try {
    claims = JSON.parse(base64UrlDecode(parts[0]));
  } catch (error) {
    throw AppError.badRequest("QR_PAYLOAD_MALFORMED", "The QR code could not be read");
  }

  const secretRow = await queryOne(
    `SELECT * FROM venue_clockin_secrets WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [Number(claims.sid), tenantId]
  );
  if (!secretRow) {
    throw AppError.badRequest("QR_SIGNATURE_INVALID", QR_REASON_MESSAGES.QR_SIGNATURE_INVALID);
  }
  if (!secretRow.is_active) {
    throw AppError.badRequest("QR_SECRET_REVOKED", "This venue QR code has been revoked");
  }
  if (secretRow.expires_at && parseWallClock(secretRow.expires_at) < new Date()) {
    throw AppError.badRequest("QR_SECRET_EXPIRED", "This venue QR code has expired");
  }

  let secret;
  try {
    secret = credentialCrypto().decrypt(JSON.parse(secretRow.secret_encrypted));
  } catch (error) {
    throw AppError.badRequest("QR_SIGNATURE_INVALID", QR_REASON_MESSAGES.QR_SIGNATURE_INVALID);
  }

  const verification = verifyQrPayload({ payload: qrPayload, secret, tenantId });
  if (!verification.valid) {
    throw AppError.badRequest(verification.reason, QR_REASON_MESSAGES[verification.reason] || "Invalid QR code");
  }

  return clockIn(
    tenantId,
    {
      employee_id,
      outlet_id: outlet_id || secretRow.outlet_id || null,
      method: CLOCK_IN_METHOD.QR,
    },
    ctx
  );
}

/* ========================================================================== */
/* Internal helpers                                                            */
/* ========================================================================== */

/**
 * Resolve the employee of a request: either an explicit id or the employee
 * record linked to the calling staff member.
 *
 * @param {number} tenantId
 * @param {number|null} employeeId
 * @returns {Promise<object>}
 */
async function resolveEmployee(tenantId, employeeId, ctx = {}) {
  const { queryOne } = db();
  let row = null;

  if (employeeId) {
    row = await queryOne(
      `SELECT * FROM employees WHERE id = ? AND tenant_id = ? LIMIT 1`,
      [Number(employeeId), tenantId]
    );
  } else if (ctx.username) {
    row = await queryOne(
      `SELECT * FROM employees WHERE tenant_id = ? AND username = ? LIMIT 1`,
      [tenantId, ctx.username]
    );
  }

  if (!row) {
    throw AppError.notFound("EMPLOYEE_NOT_FOUND", "Employee not found");
  }
  return row;
}

/**
 * Build a DATETIME literal for a back-dated attendance entry.
 *
 * @param {string} date `YYYY-MM-DD`
 * @param {string} time `HH:MM:SS`
 * @param {boolean} [nextDay] true when the time belongs to the following day
 * @returns {string|null}
 */
function backdatedTimestamp(date, time, nextDay = false) {
  const parsed = parseDateKey(date);
  if (!parsed) return null;
  if (nextDay) parsed.setDate(parsed.getDate() + 1);
  const year = parsed.getFullYear();
  const month = String(parsed.getMonth() + 1).padStart(2, "0");
  const day = String(parsed.getDate()).padStart(2, "0");
  return `${year}-${month}-${day} ${String(time || "00:00:00").slice(0, 8)}`;
}

/**
 * The current wall-clock timestamp as a MySQL DATETIME literal.
 *
 * The value is bound as a parameter, so it must be a real timestamp and not
 * the SQL expression `NOW()` (which would be stored as a string).
 *
 * @returns {string} `YYYY-MM-DD HH:MM:SS`
 */
function nowTimestamp() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  const hours = String(now.getHours()).padStart(2, "0");
  const minutes = String(now.getMinutes()).padStart(2, "0");
  const seconds = String(now.getSeconds()).padStart(2, "0");
  return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
}

/**
 * Write an audit entry without ever breaking the business operation.
 */
async function auditSafe(entry, ctx) {
  try {
    await audit().record(entry, ctx);
  } catch (error) {
    /* audit must not break the operation */
  }
}

module.exports = {
  ATTENDANCE_STATUS,
  ATTENDANCE_STATUSES,
  CLOCK_IN_METHOD,
  CLOCK_IN_METHODS,
  NON_WORKING_STATUSES,
  DEFAULT_SETTINGS,
  QR_REASON_MESSAGES,
  // pure
  parseWallClock,
  parseTimeOfDay,
  parseDateKey,
  dateKey,
  resolveOccurrence,
  scheduledWindowMinutes,
  computeAttendanceMetrics,
  resolveOvertimeThreshold,
  base64UrlEncode,
  base64UrlDecode,
  signQrBody,
  buildQrPayload,
  verifyQrPayload,
  // db
  getSettings,
  getRosterForDate,
  shapeAttendance,
  listAttendance,
  getAttendanceEntry,
  attendanceSummary,
  timesheetRows,
  clockIn,
  clockOut,
  startBreak,
  endBreak,
  bulkClockIn,
  correctAttendance,
  generateVenueSecret,
  listVenueSecrets,
  revokeVenueSecret,
  clockInWithQr,
};
