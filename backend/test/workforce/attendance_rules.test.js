/**
 * Attendance rule book — pure unit tests.
 *
 * Covers the normal day, a late arrival, an early leave, a night shift that
 * crosses midnight, a half day leave, a public holiday and an absence.
 *
 * No database is involved: every helper under test is a pure function.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  ATTENDANCE_STATUS,
  computeAttendanceMetrics,
  parseTimeOfDay,
  parseWallClock,
  dateKey,
  resolveOccurrence,
  resolveOvertimeThreshold,
  buildQrPayload,
  verifyQrPayload,
  signQrBody,
  base64UrlEncode,
  base64UrlDecode,
} = require("../../src/services/attendance.service");

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Build a local wall-clock string.
 * @param {number} year
 * @param {number} month 1..12
 * @param {number} day
 * @param {number} hour
 * @param {number} minute
 * @returns {string}
 */
function at(year, month, day, hour, minute = 0) {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")} ${String(
    hour
  ).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00`;
}

/* -------------------------------------------------------------------------- */
/* Primitives                                                                  */
/* -------------------------------------------------------------------------- */

test("parseWallClock keeps a MySQL DATETIME in the local timezone", () => {
  const parsed = parseWallClock("2026-02-10 09:30:00");
  assert.equal(parsed.getFullYear(), 2026);
  assert.equal(parsed.getMonth(), 1);
  assert.equal(parsed.getDate(), 10);
  assert.equal(parsed.getHours(), 9);
  assert.equal(parsed.getMinutes(), 30);
  assert.equal(dateKey(parsed), "2026-02-10");
});

test("parseWallClock returns null for an empty value", () => {
  assert.equal(parseWallClock(null), null);
  assert.equal(parseWallClock(undefined), null);
  assert.equal(parseWallClock(""), null);
});

test("parseTimeOfDay reads HH:MM and HH:MM:SS", () => {
  assert.equal(parseTimeOfDay("09:00:00"), 540);
  assert.equal(parseTimeOfDay("22:30"), 1350);
  assert.equal(parseTimeOfDay("nonsense"), null);
  assert.equal(parseTimeOfDay(null), null);
});

test("resolveOccurrence picks the occurrence closest to the reference", () => {
  const start = resolveOccurrence("2026-02-10", "22:00:00", at(2026, 2, 10, 21, 55));
  assert.equal(dateKey(start), "2026-02-10");
  assert.equal(start.getHours(), 22);

  const end = resolveOccurrence("2026-02-10", "06:00:00", start);
  assert.equal(dateKey(end), "2026-02-11");
  assert.equal(end.getHours(), 6);
});

/* -------------------------------------------------------------------------- */
/* The rule book                                                               */
/* -------------------------------------------------------------------------- */

test("a normal day is on time and has no overtime", () => {
  const metrics = computeAttendanceMetrics({
    shiftDate: "2026-02-11",
    clockInAt: at(2026, 2, 11, 9, 0),
    clockOutAt: at(2026, 2, 11, 17, 0),
    breakMinutes: 60,
    scheduledStart: "09:00:00",
    scheduledEnd: "17:00:00",
    graceMinutes: 10,
  });

  assert.equal(metrics.scheduled_minutes, 480);
  assert.equal(metrics.worked_minutes, 420);
  assert.equal(metrics.break_minutes, 60);
  assert.equal(metrics.late_minutes, 0);
  assert.equal(metrics.early_leave_minutes, 0);
  assert.equal(metrics.overtime_minutes, 0);
  assert.equal(metrics.status, ATTENDANCE_STATUS.PRESENT);
});

test("a late arrival is measured against the roster, minus the grace period", () => {
  const metrics = computeAttendanceMetrics({
    shiftDate: "2026-02-11",
    clockInAt: at(2026, 2, 11, 9, 45),
    clockOutAt: at(2026, 2, 11, 17, 0),
    breakMinutes: 60,
    scheduledStart: "09:00:00",
    scheduledEnd: "17:00:00",
    graceMinutes: 10,
  });

  assert.equal(metrics.late_minutes, 35);
  assert.equal(metrics.status, ATTENDANCE_STATUS.LATE);
  // 09:45 → 17:00 is 435 minutes, minus the 60 minute break
  assert.equal(metrics.worked_minutes, 375);
});

test("arriving inside the grace period is still on time", () => {
  const metrics = computeAttendanceMetrics({
    shiftDate: "2026-02-11",
    clockInAt: at(2026, 2, 11, 9, 8),
    clockOutAt: at(2026, 2, 11, 17, 0),
    breakMinutes: 60,
    scheduledStart: "09:00:00",
    scheduledEnd: "17:00:00",
    graceMinutes: 10,
  });

  assert.equal(metrics.late_minutes, 0);
  assert.equal(metrics.status, ATTENDANCE_STATUS.PRESENT);
});

test("an early leave is measured against the scheduled end", () => {
  const metrics = computeAttendanceMetrics({
    shiftDate: "2026-02-11",
    clockInAt: at(2026, 2, 11, 9, 0),
    clockOutAt: at(2026, 2, 11, 16, 0),
    breakMinutes: 60,
    scheduledStart: "09:00:00",
    scheduledEnd: "17:00:00",
    graceMinutes: 10,
  });

  assert.equal(metrics.early_leave_minutes, 60);
  assert.equal(metrics.worked_minutes, 360);
  assert.equal(metrics.status, ATTENDANCE_STATUS.PRESENT);
});

test("a night shift crossing midnight keeps its eight scheduled hours", () => {
  const metrics = computeAttendanceMetrics({
    shiftDate: "2026-02-10",
    clockInAt: at(2026, 2, 10, 21, 55),
    clockOutAt: at(2026, 2, 11, 6, 5),
    breakMinutes: 30,
    scheduledStart: "22:00:00",
    scheduledEnd: "06:00:00",
    graceMinutes: 10,
  });

  assert.equal(metrics.scheduled_minutes, 480);
  assert.equal(metrics.worked_minutes, 460);
  assert.equal(metrics.late_minutes, 0);
  assert.equal(metrics.early_leave_minutes, 0);
  assert.equal(metrics.overtime_minutes, 0);
  assert.equal(metrics.status, ATTENDANCE_STATUS.PRESENT);
});

test("a night shift that runs long produces overtime after midnight", () => {
  const metrics = computeAttendanceMetrics({
    shiftDate: "2026-02-10",
    clockInAt: at(2026, 2, 10, 22, 0),
    clockOutAt: at(2026, 2, 11, 7, 0),
    breakMinutes: 30,
    scheduledStart: "22:00:00",
    scheduledEnd: "06:00:00",
    graceMinutes: 10,
  });

  // 9 hours on the floor minus a 30 minute break = 510 minutes worked.
  assert.equal(metrics.worked_minutes, 510);
  assert.equal(metrics.overtime_minutes, 30);
  assert.equal(metrics.status, ATTENDANCE_STATUS.PRESENT);
});

test("a late arrival on a night shift is measured against the evening start", () => {
  const metrics = computeAttendanceMetrics({
    shiftDate: "2026-02-10",
    clockInAt: at(2026, 2, 10, 22, 30),
    clockOutAt: at(2026, 2, 11, 6, 0),
    breakMinutes: 30,
    scheduledStart: "22:00:00",
    scheduledEnd: "06:00:00",
    graceMinutes: 10,
  });

  assert.equal(metrics.late_minutes, 20);
  assert.equal(metrics.status, ATTENDANCE_STATUS.LATE);
});

test("a half day leave keeps the hours worked but flags the status", () => {
  const metrics = computeAttendanceMetrics({
    shiftDate: "2026-02-11",
    clockInAt: at(2026, 2, 11, 9, 0),
    clockOutAt: at(2026, 2, 11, 13, 0),
    breakMinutes: 0,
    scheduledStart: "09:00:00",
    scheduledEnd: "17:00:00",
    graceMinutes: 10,
    statusOverride: "half_day",
  });

  assert.equal(metrics.status, ATTENDANCE_STATUS.HALF_DAY);
  assert.equal(metrics.worked_minutes, 240);
  assert.equal(metrics.scheduled_minutes, 480);
});

test("a public holiday has no hours at all", () => {
  const metrics = computeAttendanceMetrics({
    shiftDate: "2026-02-11",
    clockInAt: null,
    clockOutAt: null,
    scheduledStart: "09:00:00",
    scheduledEnd: "17:00:00",
    isPublicHoliday: true,
  });

  assert.equal(metrics.status, ATTENDANCE_STATUS.HOLIDAY);
  assert.equal(metrics.worked_minutes, 0);
  assert.equal(metrics.overtime_minutes, 0);
  assert.equal(metrics.late_minutes, 0);
});

test("an explicit holiday override wins over a clock in", () => {
  const metrics = computeAttendanceMetrics({
    shiftDate: "2026-02-11",
    clockInAt: at(2026, 2, 11, 9, 0),
    clockOutAt: at(2026, 2, 11, 17, 0),
    breakMinutes: 60,
    scheduledStart: "09:00:00",
    scheduledEnd: "17:00:00",
    statusOverride: "holiday",
  });

  assert.equal(metrics.status, ATTENDANCE_STATUS.HOLIDAY);
  assert.equal(metrics.worked_minutes, 0);
});

test("an absent employee has no hours and is flagged absent", () => {
  const metrics = computeAttendanceMetrics({
    shiftDate: "2026-02-11",
    clockInAt: null,
    clockOutAt: null,
    scheduledStart: "09:00:00",
    scheduledEnd: "17:00:00",
    graceMinutes: 10,
  });

  assert.equal(metrics.status, ATTENDANCE_STATUS.ABSENT);
  assert.equal(metrics.worked_minutes, 0);
  assert.equal(metrics.late_minutes, 0);
});

test("an open entry (clocked in, not out) has no worked minutes yet", () => {
  const metrics = computeAttendanceMetrics({
    shiftDate: "2026-02-11",
    clockInAt: at(2026, 2, 11, 9, 0),
    clockOutAt: null,
    scheduledStart: "09:00:00",
    scheduledEnd: "17:00:00",
  });

  assert.equal(metrics.worked_minutes, 0);
  assert.equal(metrics.status, ATTENDANCE_STATUS.PRESENT);
});

test("an explicit overtime threshold wins over the roster length", () => {
  const metrics = computeAttendanceMetrics({
    shiftDate: "2026-02-11",
    clockInAt: at(2026, 2, 11, 9, 0),
    clockOutAt: at(2026, 2, 11, 18, 0),
    breakMinutes: 60,
    scheduledStart: "09:00:00",
    scheduledEnd: "17:00:00",
    overtimeThresholdMinutes: 480,
  });

  // 9 hours on the floor minus 60 minutes of break = 480 minutes, the
  // threshold is 480, so there is no overtime.
  assert.equal(metrics.worked_minutes, 480);
  assert.equal(metrics.overtime_minutes, 0);
});

test("resolveOvertimeThreshold falls back to the roster length", () => {
  assert.equal(resolveOvertimeThreshold({ overtime_threshold_minutes: 0 }, 480), 480);
  assert.equal(resolveOvertimeThreshold({ overtime_threshold_minutes: 480 }, 300), 480);
  assert.equal(resolveOvertimeThreshold({}, 0), null);
});

/* -------------------------------------------------------------------------- */
/* Venue clock-in QR                                                           */
/* -------------------------------------------------------------------------- */

test("a signed QR payload verifies against its secret", () => {
  const secret = "0123456789abcdef0123456789abcdef";
  const built = buildQrPayload({
    secret,
    tenantId: 7,
    secretId: 3,
    ttlSeconds: 600,
    nowMs: 1770000000000,
  });

  const result = verifyQrPayload({
    payload: built.payload,
    secret,
    tenantId: 7,
    nowMs: 1770000000000,
  });

  assert.equal(result.valid, true);
  assert.equal(result.claims.tid, 7);
  assert.equal(result.claims.sid, 3);
});

test("a tampered QR payload is rejected", () => {
  const secret = "0123456789abcdef0123456789abcdef";
  const built = buildQrPayload({ secret, tenantId: 7, secretId: 3, nowMs: 1770000000000 });

  const [body, signature] = built.payload.split(".");
  const tampered = `${body}.${signature.slice(0, -2)}xx`;

  const result = verifyQrPayload({
    payload: tampered,
    secret,
    tenantId: 7,
    nowMs: 1770000000000,
  });

  assert.equal(result.valid, false);
  assert.equal(result.reason, "QR_SIGNATURE_INVALID");
});

test("a QR payload of another tenant is rejected", () => {
  const secret = "0123456789abcdef0123456789abcdef";
  const built = buildQrPayload({ secret, tenantId: 7, secretId: 3, nowMs: 1770000000000 });

  const result = verifyQrPayload({
    payload: built.payload,
    secret,
    tenantId: 8,
    nowMs: 1770000000000,
  });

  assert.equal(result.valid, false);
  assert.equal(result.reason, "QR_TENANT_MISMATCH");
});

test("an expired QR payload is rejected", () => {
  const secret = "0123456789abcdef0123456789abcdef";
  const built = buildQrPayload({
    secret,
    tenantId: 7,
    secretId: 3,
    ttlSeconds: 60,
    nowMs: 1770000000000,
  });

  const result = verifyQrPayload({
    payload: built.payload,
    secret,
    tenantId: 7,
    nowMs: 1770000000000 + 120000,
  });

  assert.equal(result.valid, false);
  assert.equal(result.reason, "QR_PAYLOAD_EXPIRED");
});

test("the QR payload body is tamper evident", () => {
  const secret = "0123456789abcdef0123456789abcdef";
  const body = base64UrlEncode(JSON.stringify({ v: 1, tid: 7, sid: 3, exp: 9999999999 }));
  const signature = signQrBody(secret, body);

  assert.equal(base64UrlDecode(body), JSON.stringify({ v: 1, tid: 7, sid: 3, exp: 9999999999 }));
  assert.notEqual(signature, signQrBody("another-secret", body));
});
