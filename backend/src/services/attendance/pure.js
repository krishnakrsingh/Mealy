/** Attendance pure helpers - extracted verbatim, no DB access. */
const { AppError } = require("../../utils/errors");
const crypto = require("crypto");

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

module.exports = { ATTENDANCE_STATUS, ATTENDANCE_STATUSES, CLOCK_IN_METHOD, CLOCK_IN_METHODS, NON_WORKING_STATUSES, DEFAULT_SETTINGS, QR_REASON_MESSAGES, parseWallClock, parseTimeOfDay, parseDateKey, dateKey, resolveOccurrence, scheduledWindowMinutes, computeAttendanceMetrics, resolveOvertimeThreshold, base64UrlEncode, base64UrlDecode, signQrBody, buildQrPayload, verifyQrPayload };
