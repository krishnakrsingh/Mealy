/**
 * Payroll slip computation — pure unit tests.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  computePayrollSlip,
  sumSlips,
  buildFallbackProfile,
} = require("../../src/services/payroll.service");

/**
 * @param {object} overrides
 * @returns {object}
 */
function profile(overrides = {}) {
  return {
    pay_type: "hourly",
    rate: 150,
    overtime_multiplier: 1.5,
    working_days_per_month: 26,
    working_hours_per_day: 8,
    ...overrides,
  };
}

test("an hourly employee is paid for the hours they worked", () => {
  const slip = computePayrollSlip({
    profile: profile(),
    workedMinutes: 480,
    overtimeMinutes: 0,
  });

  // 8 hours at 150.00 = 1200.00 = 120000 minor units
  assert.equal(slip.basic_minor, 120000);
  assert.equal(slip.overtime_minor, 0);
  assert.equal(slip.gross_minor, 120000);
  assert.equal(slip.net_minor, 120000);
  assert.equal(slip.pay_type, "hourly");
});

test("the overtime is paid with the multiplier", () => {
  const slip = computePayrollSlip({
    profile: profile(),
    workedMinutes: 540,
    overtimeMinutes: 60,
  });

  assert.equal(slip.basic_minor, 135000); // 9 hours
  assert.equal(slip.overtime_minor, 22500); // 1 hour at 150 x 1.5
  assert.equal(slip.gross_minor, 157500);
  assert.equal(slip.net_minor, 157500);
});

test("a monthly salary is prorated over the working days of the month", () => {
  const slip = computePayrollSlip({
    profile: profile({ pay_type: "monthly", rate: 30000 }),
    workedMinutes: 480,
    payDays: 13,
  });

  // 13 of 26 working days = half of 30000.00
  assert.equal(slip.basic_minor, 1500000);
});

test("a daily employee is paid per day", () => {
  const slip = computePayrollSlip({
    profile: profile({ pay_type: "daily", rate: 700 }),
    workedMinutes: 480,
    payDays: 26,
  });

  assert.equal(slip.basic_minor, 26 * 70000);
});

test("a weekly employee is prorated over the weeks of the period", () => {
  const slip = computePayrollSlip({
    profile: profile({ pay_type: "weekly", rate: 8000 }),
    workedMinutes: 480,
    payDays: 26,
  });

  // 26 working days = 26 / (26 / 7) = 7 weeks
  assert.equal(slip.basic_minor, 7 * 800000);
});

test("a per shift employee is paid per shift", () => {
  const slip = computePayrollSlip({
    profile: profile({ pay_type: "per_shift", rate: 900 }),
    workedMinutes: 480,
    shiftCount: 6,
  });

  assert.equal(slip.basic_minor, 6 * 90000);
});

test("a per cover employee is paid per cover", () => {
  const slip = computePayrollSlip({
    profile: profile({ pay_type: "per_cover", rate: 25 }),
    workedMinutes: 480,
    coverCount: 120,
  });

  assert.equal(slip.basic_minor, 120 * 2500);
});

test("a commission employee gets a percentage of the attributed revenue", () => {
  const slip = computePayrollSlip({
    profile: profile({ pay_type: "commission", rate: 5 }),
    workedMinutes: 480,
    payDays: 26,
    commissionBaseMinor: 1000000,
  });

  // 5% of 10 000.00
  assert.equal(slip.basic_minor, 50000);
});

test("tips, bonuses and deductions are itemised", () => {
  const slip = computePayrollSlip({
    profile: profile(),
    workedMinutes: 480,
    tipMinor: 5000,
    adjustments: [
      { kind: "bonus", amount_minor: 10000 },
      { kind: "deduction", amount_minor: 2500 },
    ],
  });

  assert.equal(slip.basic_minor, 120000);
  assert.equal(slip.tip_minor, 5000);
  assert.equal(slip.bonus_minor, 10000);
  assert.equal(slip.deduction_minor, 2500);
  assert.equal(slip.gross_minor, 135000);
  assert.equal(slip.net_minor, 132500);

  const codes = slip.breakdown.map((item) => item.code);
  assert.deepEqual(codes, ["basic", "overtime", "bonus", "tips", "deduction"]);
  assert.equal(slip.breakdown.find((item) => item.code === "deduction").amount_minor, -2500);
});

test("the breakdown always adds up to the net amount", () => {
  const slip = computePayrollSlip({
    profile: profile({ pay_type: "monthly", rate: 24000 }),
    workedMinutes: 600,
    overtimeMinutes: 120,
    payDays: 20,
    tipMinor: 1234,
    adjustments: [{ kind: "bonus", amount_minor: 500 }, { kind: "deduction", amount_minor: 250 }],
  });

  const sum = slip.breakdown.reduce((total, item) => total + item.amount_minor, 0);
  assert.equal(sum, slip.net_minor);
});

test("an employee without a profile falls back to the monthly salary", () => {
  const derived = buildFallbackProfile({ monthly_salary: 30000, hourly_rate: 0 });
  assert.equal(derived.pay_type, "monthly");
  assert.equal(derived.rate, 30000);

  const derivedHourly = buildFallbackProfile({ monthly_salary: 0, hourly_rate: 120 });
  assert.equal(derivedHourly.pay_type, "hourly");
  assert.equal(derivedHourly.rate, 120);

  assert.equal(buildFallbackProfile({ monthly_salary: 0, hourly_rate: 0 }), null);
});

test("sumSlips aggregates the run totals", () => {
  const totals = sumSlips([
    { gross_minor: 100, basic_minor: 80, overtime_minor: 10, bonus_minor: 5, tip_minor: 5, deduction_minor: 2, net_minor: 98 },
    { gross_minor: 200, basic_minor: 150, overtime_minor: 20, bonus_minor: 10, tip_minor: 20, deduction_minor: 0, net_minor: 200 },
  ]);

  assert.equal(totals.gross_minor, 300);
  assert.equal(totals.basic_minor, 230);
  assert.equal(totals.overtime_minor, 30);
  assert.equal(totals.bonus_minor, 15);
  assert.equal(totals.tip_minor, 25);
  assert.equal(totals.deduction_minor, 2);
  assert.equal(totals.net_minor, 298);
});
