/**
 * Closing cycle + enforcement (3.5) and auto clock-out on idle (3.13) — pure
 * unit tests. No database is involved: every helper under test is a pure
 * function of the closing_cycle.service module.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  parseClockMinutes,
  isInsideClosingWindow,
  evaluateOrderingAllowed,
  canTransition,
  isIdleBeyondThreshold,
} = require("../../src/services/closing_cycle.service");

/** Build a local wall-clock Date. */
function at(hours, minutes) {
  const d = new Date();
  d.setHours(hours, minutes, 0, 0);
  return d;
}

/* -------------------------------------------------------------------------- */
/* Clock parsing                                                              */
/* -------------------------------------------------------------------------- */

test("parseClockMinutes reads HH:MM and HH:MM:SS", () => {
  assert.equal(parseClockMinutes("23:00:00"), 23 * 60);
  assert.equal(parseClockMinutes("01:30"), 90);
  assert.equal(parseClockMinutes("24:00"), null);
  assert.equal(parseClockMinutes(null), null);
});

/* -------------------------------------------------------------------------- */
/* The closing window                                                         */
/* -------------------------------------------------------------------------- */

const CROSS = { start_time: "23:00:00", end_time: "01:00:00", cross_midnight: 1, enforce_block: 1 };

test("a cross-midnight window matches after start and before end", () => {
  assert.equal(isInsideClosingWindow(CROSS, at(23, 30)), true);
  assert.equal(isInsideClosingWindow(CROSS, at(0, 30)), true);
  assert.equal(isInsideClosingWindow(CROSS, at(12, 0)), false);
});

test("a same-day window matches between start and end only", () => {
  const same = { ...CROSS, start_time: "10:00:00", end_time: "12:00:00", cross_midnight: 0 };
  assert.equal(isInsideClosingWindow(same, at(10, 0)), true);
  assert.equal(isInsideClosingWindow(same, at(11, 59)), true);
  assert.equal(isInsideClosingWindow(same, at(12, 0)), false);
  assert.equal(isInsideClosingWindow(same, at(9, 0)), false);
});

test("enforce_block = 0 never blocks", () => {
  const soft = { ...CROSS, enforce_block: 0 };
  assert.equal(isInsideClosingWindow(soft, at(23, 30)), false);
});

/* -------------------------------------------------------------------------- */
/* The guard decision                                                         */
/* -------------------------------------------------------------------------- */

test("no config means ordering is always allowed", () => {
  const verdict = evaluateOrderingAllowed({ config: null, cycle: null, bypass: false });
  assert.equal(verdict.allowed, true);
});

test("a cycle in the closing state refuses ordering with POS_CLOSED", () => {
  const verdict = evaluateOrderingAllowed({
    config: CROSS,
    cycle: { state: "closing", business_date: "2026-10-23" },
    bypass: false,
  });
  assert.equal(verdict.allowed, false);
  assert.equal(verdict.code, "POS_CLOSED");
});

test("a manager bypass wins even while closing", () => {
  const verdict = evaluateOrderingAllowed({
    config: CROSS,
    cycle: { state: "closing", business_date: "2026-10-23" },
    bypass: true,
  });
  assert.equal(verdict.allowed, true);
  assert.equal(verdict.bypassed, true);
});

test("a closed cycle reopens ordering", () => {
  const verdict = evaluateOrderingAllowed({
    config: CROSS,
    cycle: { state: "closed", business_date: "2026-10-23" },
    bypass: false,
  });
  assert.equal(verdict.allowed, true);
});

test("being inside the configured window blocks with POS_CLOSED", () => {
  const verdict = evaluateOrderingAllowed({
    config: CROSS,
    cycle: { state: "open", business_date: "2026-10-23" },
    at: at(23, 15),
    bypass: false,
  });
  assert.equal(verdict.allowed, false);
  assert.equal(verdict.code, "POS_CLOSED");
});

/* -------------------------------------------------------------------------- */
/* The state machine                                                          */
/* -------------------------------------------------------------------------- */

test("the cycle state machine is open -> closing -> closed", () => {
  assert.equal(canTransition("open", "closing"), true);
  assert.equal(canTransition("closing", "closed"), true);
  assert.equal(canTransition("open", "closed"), false);
  assert.equal(canTransition("closing", "open"), false);
  assert.equal(canTransition("closed", "open"), false);
  assert.equal(canTransition("open", "open"), false);
});

/* -------------------------------------------------------------------------- */
/* Auto clock-out on idle (3.13)                                              */
/* -------------------------------------------------------------------------- */

test("idle beyond threshold is detected from the last activity", () => {
  const clockIn = "2026-10-23 09:00:00";
  const idle = "2026-10-23 10:00:00";
  const now = "2026-10-23 10:15:00";
  assert.equal(isIdleBeyondThreshold({ clockInAt: clockIn, lastActivityAt: idle, now, thresholdMinutes: 15 }), true);
  assert.equal(isIdleBeyondThreshold({ clockInAt: clockIn, lastActivityAt: idle, now, thresholdMinutes: 16 }), false);
});

test("a zero or negative threshold disables auto clock-out", () => {
  assert.equal(
    isIdleBeyondThreshold({ clockInAt: "09:00:00", lastActivityAt: "09:00:00", now: "18:00:00", thresholdMinutes: 0 }),
    false
  );
});

test("idle time falls back to the clock-in when there is no activity", () => {
  assert.equal(
    isIdleBeyondThreshold({
      clockInAt: "2026-10-23 09:00:00",
      lastActivityAt: null,
      now: "2026-10-23 09:31:00",
      thresholdMinutes: 30,
    }),
    true
  );
});
