/**
 * Facade split: payroll.service re-exports the pure helpers from
 * payroll/pure. The public export surface (Object.keys) must be
 * identical before and after the split.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const facade = require("../../src/services/payroll.service");
const pure = require("../../src/services/payroll/pure");

test("the payroll facade keeps an identical export surface", () => {
  assert.deepEqual(Object.keys(facade), [
    "RUN_STATUSES",
    "SLIP_STATUSES",
    "ADJUSTMENT_KINDS",
    "PAID_DAY_STATUSES",
    "computePayrollSlip",
    "sumSlips",
    "buildFallbackProfile",
    "shapeSlip",
    "shapeRun",
    "listPayrollRuns",
    "createPayrollRun",
    "getPayrollRun",
    "listPayrollSlips",
    "getPayrollSlip",
    "processPayrollRun",
    "approvePayrollRun",
    "markPayrollRunPaid",
    "cancelPayrollRun",
    "addPayrollAdjustment",
    "listEmployeeSlips",
    "resolveCurrency",
  ]);
});

test("the facade re-exports the pure functions (identity)", () => {
  assert.equal(facade.computePayrollSlip, pure.computePayrollSlip);
  assert.equal(facade.sumSlips, pure.sumSlips);
  assert.equal(facade.buildFallbackProfile, pure.buildFallbackProfile);
  assert.equal(facade.shapeSlip, pure.shapeSlip);
  assert.equal(facade.shapeRun, pure.shapeRun);
});

test("validatePayrollPeriod accepts a valid range and rejects bad input", () => {
  assert.deepEqual(
    pure.validatePayrollPeriod({ period_start: "2026-11-01", period_end: "2026-11-30" }),
    { periodStart: "2026-11-01", periodEnd: "2026-11-30" }
  );

  assert.throws(
    () => pure.validatePayrollPeriod({ period_start: "01/11/2026", period_end: "2026-11-30" }),
    (err) => err && err.code === "INVALID_DATE"
  );
  assert.throws(
    () => pure.validatePayrollPeriod({ period_start: "2026-11-30", period_end: "2026-11-01" }),
    (err) => err && err.code === "INVALID_DATE_RANGE"
  );
});

test("the run status guards are pure", () => {
  assert.doesNotThrow(() => pure.assertRunProcessable("draft"));
  assert.doesNotThrow(() => pure.assertRunProcessable("processing"));
  assert.throws(() => pure.assertRunProcessable("completed"), (err) => err && err.code === "PAYROLL_RUN_NOT_PROCESSABLE");

  assert.doesNotThrow(() => pure.assertRunApprovable("completed"));
  assert.throws(() => pure.assertRunApprovable("draft"), (err) => err && err.code === "PAYROLL_RUN_NOT_COMPLETED");

  assert.doesNotThrow(() => pure.assertRunCancellable("draft"));
  assert.throws(() => pure.assertRunCancellable("completed"), (err) => err && err.code === "PAYROLL_RUN_LOCKED");
});

test("validateAdjustment accepts a bonus and rejects bad input", () => {
  assert.deepEqual(pure.validateAdjustment({ kind: "Bonus", amount: 50 }), {
    kind: "bonus",
    amountMajor: 50,
  });

  assert.throws(() => pure.validateAdjustment({ kind: "gift", amount: 50 }), (err) => err && err.code === "INVALID_ADJUSTMENT_KIND");
  assert.throws(() => pure.validateAdjustment({ kind: "bonus", amount: 0 }), (err) => err && err.code === "INVALID_AMOUNT");
});

test("computeAdjustmentTotals recomputes gross and net", () => {
  const totals = pure.computeAdjustmentTotals(
    [
      { kind: "bonus", amount: 100 },
      { kind: "deduction", amount: 25 },
    ],
    { basic_amount: 1000, overtime_amount: 0, tip_amount: 0 },
    "INR"
  );

  assert.equal(totals.bonusMinor, 10000);
  assert.equal(totals.deductionMinor, 2500);
  assert.equal(totals.grossMinor, 110000);
  assert.equal(totals.netMinor, 107500);
});
