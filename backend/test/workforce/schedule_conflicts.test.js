/**
 * Roster builder and conflict detection — pure unit tests.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  CONFLICT_TYPES,
  expandWeekPlan,
  detectConflicts,
  startOfWeek,
  addDays,
  daysBetween,
  normalizeTime,
  shiftWindow,
} = require("../../src/services/schedule.service");

/** Monday 9 February 2026. */
const WEEK_START = "2026-02-09";

/**
 * @param {object} overrides
 * @returns {object}
 */
function template(overrides = {}) {
  return {
    id: 10,
    name: "Morning",
    start_time: "09:00:00",
    end_time: "17:00:00",
    break_minutes: 60,
    ...overrides,
  };
}

test("the week starts on the Monday", () => {
  assert.equal(startOfWeek("2026-02-11"), WEEK_START);
  assert.equal(startOfWeek("2026-02-09"), WEEK_START);
  assert.equal(startOfWeek("2026-02-15"), WEEK_START);
});

test("addDays and daysBetween walk the calendar", () => {
  assert.equal(addDays(WEEK_START, 1), "2026-02-10");
  assert.equal(addDays("2026-02-28", 1), "2026-03-01");
  assert.equal(daysBetween(WEEK_START, "2026-02-16"), 7);
});

test("normalizeTime always returns HH:MM:SS", () => {
  assert.equal(normalizeTime("9:05"), "09:05:00");
  assert.equal(normalizeTime("22:30:00"), "22:30:00");
  assert.throws(() => normalizeTime("nope"), /HH:MM/);
});

test("a weekly plan expands into one shift per day", () => {
  const drafts = expandWeekPlan({
    week_start: WEEK_START,
    templates: { 10: template() },
    assignments: [{ employee_id: 1, template_id: 10, days: [1, 2, 3] }],
  });

  assert.equal(drafts.length, 3);
  assert.deepEqual(
    drafts.map((draft) => draft.shift_date),
    ["2026-02-09", "2026-02-10", "2026-02-11"]
  );
  assert.equal(drafts[0].start_time, "09:00:00");
  assert.equal(drafts[0].end_time, "17:00:00");
  assert.equal(drafts[0].break_minutes, 60);
});

test("a plan without days covers the whole working week", () => {
  const drafts = expandWeekPlan({
    week_start: WEEK_START,
    templates: { 10: template() },
    assignments: [{ employee_id: 1, template_id: 10 }],
  });

  assert.equal(drafts.length, 5);
  assert.equal(drafts[4].shift_date, "2026-02-13");
});

test("explicit shifts are taken over", () => {
  const drafts = expandWeekPlan({
    week_start: WEEK_START,
    shifts: [
      {
        employee_id: 4,
        shift_date: "2026-02-12",
        start_time: "14:00",
        end_time: "22:00",
        break_minutes: 30,
      },
    ],
  });

  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].start_time, "14:00:00");
  assert.equal(drafts[0].end_time, "22:00:00");
});

test("two overlapping shifts of the same employee are reported", () => {
  const drafts = expandWeekPlan({
    week_start: WEEK_START,
    shifts: [
      {
        employee_id: 1,
        shift_date: "2026-02-09",
        start_time: "09:00",
        end_time: "17:00",
      },
      {
        employee_id: 1,
        shift_date: "2026-02-09",
        start_time: "16:00",
        end_time: "20:00",
      },
    ],
  });

  const conflicts = detectConflicts(drafts, { baseDate: WEEK_START });
  const overlap = conflicts.find((c) => c.type === CONFLICT_TYPES.OVERLAP);
  assert.ok(overlap, "an overlap conflict is expected");
  assert.equal(overlap.employee_id, 1);
  assert.equal(overlap.shift_date, "2026-02-09");
});

test("a shift that is already in the roster is reported as a duplicate", () => {
  const drafts = expandWeekPlan({
    week_start: WEEK_START,
    shifts: [
      {
        employee_id: 1,
        shift_date: "2026-02-09",
        start_time: "09:00",
        end_time: "17:00",
      },
    ],
  });

  const conflicts = detectConflicts(drafts, {
    baseDate: WEEK_START,
    existingShifts: [
      {
        id: 99,
        employee_id: 1,
        shift_date: "2026-02-09",
        start_time: "09:00:00",
        end_time: "17:00:00",
      },
    ],
  });

  assert.ok(conflicts.some((c) => c.type === CONFLICT_TYPES.DUPLICATE));
});

test("a shift on a public holiday is reported", () => {
  const drafts = expandWeekPlan({
    week_start: WEEK_START,
    shifts: [
      {
        employee_id: 1,
        shift_date: "2026-02-09",
        start_time: "09:00",
        end_time: "17:00",
      },
    ],
  });

  const conflicts = detectConflicts(drafts, {
    baseDate: WEEK_START,
    holidayMap: { "2026-02-09": { name: "Republic Day" } },
  });

  const holiday = conflicts.find((c) => c.type === CONFLICT_TYPES.HOLIDAY);
  assert.ok(holiday);
  assert.equal(holiday.severity, "warning");
  assert.match(holiday.message, /Republic Day/);
});

test("a roster that breaks the daily maximum is reported", () => {
  const drafts = expandWeekPlan({
    week_start: WEEK_START,
    shifts: [
      {
        employee_id: 1,
        shift_date: "2026-02-09",
        start_time: "09:00",
        end_time: "17:00",
      },
      {
        employee_id: 1,
        shift_date: "2026-02-09",
        start_time: "17:00",
        end_time: "21:00",
      },
    ],
  });

  const conflicts = detectConflicts(drafts, {
    baseDate: WEEK_START,
    maxDailyMinutes: 600,
    maxWeeklyMinutes: 3000,
  });

  const daily = conflicts.find((c) => c.type === CONFLICT_TYPES.MAX_DAILY_HOURS);
  assert.ok(daily);
  assert.equal(daily.minutes, 720);
  assert.equal(daily.limit, 600);
});

test("a roster that breaks the weekly maximum is reported", () => {
  const drafts = expandWeekPlan({
    week_start: WEEK_START,
    shifts: [
      {
        employee_id: 1,
        shift_date: "2026-02-09",
        start_time: "09:00",
        end_time: "17:00",
      },
      {
        employee_id: 1,
        shift_date: "2026-02-10",
        start_time: "09:00",
        end_time: "17:00",
      },
    ],
  });

  const conflicts = detectConflicts(drafts, {
    baseDate: WEEK_START,
    maxDailyMinutes: 900,
    maxWeeklyMinutes: 600,
  });

  const weekly = conflicts.find((c) => c.type === CONFLICT_TYPES.MAX_WEEKLY_HOURS);
  assert.ok(weekly);
  assert.equal(weekly.minutes, 960);
});

test("a clean plan produces no conflict", () => {
  const drafts = expandWeekPlan({
    week_start: WEEK_START,
    templates: { 10: template() },
    assignments: [{ employee_id: 1, template_id: 10, days: [1, 2] }],
  });

  const conflicts = detectConflicts(drafts, {
    baseDate: WEEK_START,
    maxDailyMinutes: 600,
    maxWeeklyMinutes: 2400,
  });

  assert.deepEqual(conflicts, []);
});

test("a shift that crosses midnight is measured until the next day", () => {
  const window = shiftWindow(
    { shift_date: "2026-02-09", start_time: "22:00:00", end_time: "06:00:00" },
    WEEK_START
  );
  assert.equal(window.minutes, 480);
  assert.equal(window.startAbs, 22 * 60);
  assert.equal(window.endAbs, 24 * 60 + 6 * 60);
});
