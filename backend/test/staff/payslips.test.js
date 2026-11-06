/**
 * Payslips (4.10).
 *
 * `computePayrollSlip` turns attendance minutes, pay days, covers and
 * adjustments into a payslip, entirely in integer minor units through
 * `src/utils/money.js`. `sumSlips` rolls the slips of a payroll run up into
 * the run totals. Both are pure, so no database is needed.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { computePayrollSlip, sumSlips } = require("../../src/services/payroll.service");
const { toMinor } = require("../../src/utils/money");

/* -------------------------------------------------------------------------- */
/* Hourly pay                                                                 */
/* -------------------------------------------------------------------------- */

test("an hourly slip pays the worked minutes at the rate", () => {
  const slip = computePayrollSlip({
    profile: { pay_type: "hourly", rate: 120.5 },
    workedMinutes: 960, // 16 hours
  });

  assert.equal(slip.basic_minor, 16 * toMinor(120.5));
  assert.equal(slip.gross_minor, slip.basic_minor);
  assert.equal(slip.net_minor, slip.basic_minor);
  assert.equal(slip.worked_minutes, 960);
});

test("overtime pays the hourly equivalent times the multiplier", () => {
  const slip = computePayrollSlip({
    profile: { pay_type: "hourly", rate: 100, overtime_multiplier: 1.5 },
    workedMinutes: 960, // 16 h
    overtimeMinutes: 120, // 2 h beyond the roster
  });

  assert.equal(slip.basic_minor, 16 * 10000);
  assert.equal(slip.overtime_minor, 2 * 10000 * 1.5);
  assert.equal(slip.gross_minor, slip.basic_minor + slip.overtime_minor);
});

/* -------------------------------------------------------------------------- */
/* Other pay types                                                            */
/* -------------------------------------------------------------------------- */

test("a monthly slip pays the pay days as a share of the working month", () => {
  const slip = computePayrollSlip({
    profile: { pay_type: "monthly", rate: 26000, working_days_per_month: 26 },
    payDays: 26,
  });

  assert.equal(slip.basic_minor, toMinor(26000));
  assert.equal(slip.pay_days, 26);
});

test("a daily slip pays the rate once per pay day", () => {
  const slip = computePayrollSlip({
    profile: { pay_type: "daily", rate: 800 },
    payDays: 5,
  });

  assert.equal(slip.basic_minor, 5 * toMinor(800));
});

test("a per-cover slip pays the rate once per cover", () => {
  const slip = computePayrollSlip({
    profile: { pay_type: "per_cover", rate: 25 },
    coverCount: 40,
  });

  assert.equal(slip.basic_minor, 40 * toMinor(25));
});

test("a commission slip pays the percentage of the commission base", () => {
  const slip = computePayrollSlip({
    profile: { pay_type: "commission", rate: 8 },
    commissionBaseMinor: 500000,
  });

  assert.equal(slip.basic_minor, 40000);
});

/* -------------------------------------------------------------------------- */
/* Adjustments, tips and the net                                              */
/* -------------------------------------------------------------------------- */

test("bonuses and tips add up, deductions reduce the net", () => {
  const slip = computePayrollSlip({
    profile: { pay_type: "hourly", rate: 100 },
    workedMinutes: 480, // 8 h
    tipMinor: 50000,
    adjustments: [
      { kind: "bonus", amount_minor: 25000, note: "Festival bonus" },
      { kind: "deduction", amount_minor: 10000, note: "Advance" },
    ],
  });

  assert.equal(slip.basic_minor, 8 * 10000);
  assert.equal(slip.tip_minor, 50000);
  assert.equal(slip.bonus_minor, 25000);
  assert.equal(slip.deduction_minor, 10000);
  assert.equal(slip.gross_minor, 80000 + 50000 + 25000);
  assert.equal(slip.net_minor, 145000);

  const deductionLine = slip.breakdown.find((line) => line.code === "deduction");
  assert.equal(deductionLine.amount_minor, -10000, "the deduction is negative on the slip");
});

test("a negative adjustment amount can never pay the employee", () => {
  const slip = computePayrollSlip({
    profile: { pay_type: "hourly", rate: 100 },
    workedMinutes: 0,
    adjustments: [{ kind: "bonus", amount_minor: -5000 }],
  });

  assert.equal(slip.bonus_minor, 0);
  assert.equal(slip.gross_minor, 0);
});

/* -------------------------------------------------------------------------- */
/* Run totals                                                                 */
/* -------------------------------------------------------------------------- */

test("the run totals are the sum of the slips", () => {
  const slips = [
    computePayrollSlip({ profile: { pay_type: "hourly", rate: 100 }, workedMinutes: 480 }),
    computePayrollSlip({ profile: { pay_type: "daily", rate: 800 }, payDays: 5 }),
    computePayrollSlip({ profile: { pay_type: "hourly", rate: 100 }, workedMinutes: 480, tipMinor: 5000 }),
  ];

  const totals = sumSlips(slips);
  const byHand = slips.reduce((acc, slip) => acc + slip.net_minor, 0);

  assert.equal(totals.net_minor, byHand);
  assert.equal(totals.gross_minor, slips.reduce((acc, slip) => acc + slip.gross_minor, 0));
  assert.equal(totals.tip_minor, 5000);
  assert.equal(totals.deduction_minor, 0);
});

test("the totals of an empty run are zero", () => {
  const totals = sumSlips([]);
  assert.equal(totals.gross_minor, 0);
  assert.equal(totals.net_minor, 0);
});
