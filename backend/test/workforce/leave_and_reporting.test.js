/**
 * Leave days, balances and the labour cost CSV export — pure unit tests.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  countLeaveDays,
  computeLeaveBalance,
  leaveDates,
  dateRange,
} = require("../../src/services/leave.service");

const {
  toCsv,
  escapeCsvCell,
  percentageOf,
  monthRange,
  workingDaysInPeriod,
} = require("../../src/services/labour_report.service");

/* -------------------------------------------------------------------------- */
/* Leave days                                                                  */
/* -------------------------------------------------------------------------- */

test("a full week of leave counts six working days (Sunday is the weekly off)", () => {
  // Monday 9 February 2026 to Sunday 15 February 2026
  assert.equal(countLeaveDays("2026-02-09", "2026-02-15"), 6);
});

test("a range without any working day counts zero", () => {
  // Sunday 15 February 2026 is the weekly off
  assert.equal(countLeaveDays("2026-02-15", "2026-02-15"), 0);
});

test("a public holiday is not charged", () => {
  assert.equal(
    countLeaveDays("2026-02-09", "2026-02-13", { holidays: ["2026-02-11"] }),
    4
  );
});

test("a half day leave counts half a day", () => {
  assert.equal(countLeaveDays("2026-02-11", "2026-02-11", { halfDay: true }), 0.5);
});

test("a single working day counts one day", () => {
  assert.equal(countLeaveDays("2026-02-11", "2026-02-11"), 1);
});

test("the leave dates skip the weekly off days and the holidays", () => {
  const dates = leaveDates("2026-02-09", "2026-02-15", { holidays: ["2026-02-11"] });
  assert.deepEqual(dates, [
    "2026-02-09",
    "2026-02-10",
    "2026-02-12",
    "2026-02-13",
    "2026-02-14",
  ]);
});

test("the date range is inclusive", () => {
  assert.equal(dateRange("2026-02-09", "2026-02-11").length, 3);
  assert.equal(dateRange("2026-02-09", "2026-02-11")[0], "2026-02-09");
});

/* -------------------------------------------------------------------------- */
/* Balances                                                                    */
/* -------------------------------------------------------------------------- */

test("the leave balance is the entitlement plus the carry forward minus the usage", () => {
  const balance = computeLeaveBalance({
    entitled: 18,
    used: 5,
    carried_forward: 3,
  });

  assert.equal(balance.entitled, 18);
  assert.equal(balance.used, 5);
  assert.equal(balance.carried_forward, 3);
  assert.equal(balance.available, 16);
});

test("an empty balance has nothing available", () => {
  const balance = computeLeaveBalance({});
  assert.equal(balance.available, 0);
});

test("the balance never goes negative because of the rounding", () => {
  const balance = computeLeaveBalance({ entitled: 10, used: 4.5, carried_forward: 0 });
  assert.equal(balance.available, 5.5);
});

/* -------------------------------------------------------------------------- */
/* Reporting helpers                                                           */
/* -------------------------------------------------------------------------- */

test("a CSV cell is escaped when it contains a comma, a quote or a newline", () => {
  assert.equal(escapeCsvCell("plain"), "plain");
  assert.equal(escapeCsvCell("a,b"), '"a,b"');
  assert.equal(escapeCsvCell('say "hi"'), '"say ""hi"""');
  assert.equal(escapeCsvCell("line\nbreak"), '"line\nbreak"');
  assert.equal(escapeCsvCell(null), "");
  assert.equal(escapeCsvCell(undefined), "");
});

test("the CSV document has a header and one line per row", () => {
  const csv = toCsv(
    [
      { name: "Asha", hours: 8 },
      { name: "Bala", hours: 7.5 },
    ],
    [
      { key: "name", label: "Employee" },
      { key: "hours", label: "Hours" },
    ]
  );

  assert.equal(csv, "Employee,Hours\nAsha,8\nBala,7.5");
});

test("the labour cost percentage is rounded to two decimals", () => {
  assert.equal(percentageOf(2500, 10000), 25);
  assert.equal(percentageOf(1, 3), 33.33);
  assert.equal(percentageOf(100, 0), 0);
});

test("the month range covers the whole month", () => {
  assert.deepEqual(monthRange(2026, 2), { from: "2026-02-01", to: "2026-02-28" });
  assert.deepEqual(monthRange(2024, 2), { from: "2024-02-01", to: "2024-02-29" });
});

test("the working days of a period exclude the weekly off day", () => {
  assert.equal(workingDaysInPeriod("2026-02-09", "2026-02-15"), 6);
  assert.equal(workingDaysInPeriod("2026-02-09", "2026-02-09"), 1);
});
