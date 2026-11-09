/**
 * Smoke tests for general_ledger service (name-matched coverage).
 *
 * DB-free: exercises the pure module (./general_ledger/pure) plus the
 * facade's export surface contract via the pure module shape.
 * The SQL-backed facade is covered indirectly by trial-balance /
 * profit-loss tests; this file closes the name-matched gap.
 */

process.env.NODE_ENV = "test";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const pure = require("../../src/services/general_ledger/pure");

test("pure module exposes the expected surface", () => {
  for (const fn of [
    "normaliseRows",
    "ageingBucket",
    "daysBetween",
    "computeRunningBalance",
    "summariseTrialBalance",
    "computeProfitAndLoss",
    "computeBalanceSheet",
    "computeCashFlow",
    "summariseAgeing",
    "summariseExpenses",
    "toMajor",
  ]) {
    assert.equal(typeof pure[fn], "function", `pure.${fn} should be a function`);
  }
  assert.deepEqual(pure.AGEING_BUCKETS, ["current", "30", "60", "90", "120+"]);
});

test("normaliseRows handles pooled and raw shapes", () => {
  assert.deepEqual(pure.normaliseRows(null), []);
  assert.deepEqual(pure.normaliseRows("nope"), []);
  assert.deepEqual(pure.normaliseRows([{ id: 1 }]), [{ id: 1 }]);
  assert.deepEqual(pure.normaliseRows([[{ id: 2 }], ["id"]]), [{ id: 2 }]);
});

test("ageingBucket classifies overdue days", () => {
  assert.equal(pure.ageingBucket(-5), "current");
  assert.equal(pure.ageingBucket(0), "current");
  assert.equal(pure.ageingBucket(15), "30");
  assert.equal(pure.ageingBucket(45), "60");
  assert.equal(pure.ageingBucket(75), "90");
  assert.equal(pure.ageingBucket(200), "120+");
});

test("daysBetween counts whole days", () => {
  assert.equal(pure.daysBetween(new Date(2026, 0, 1), new Date(2026, 0, 11)), 10);
  assert.equal(pure.daysBetween("2026-01-11", "2026-01-01"), -10);
  assert.equal(pure.daysBetween("bad", "2026-01-01"), 0);
});

test("computeRunningBalance accumulates debit minus credit", () => {
  const rows = pure.computeRunningBalance(
    [
      { debit_minor: 10000, credit_minor: 0 },
      { debit_minor: 0, credit_minor: 2500 },
    ],
    5000
  );
  assert.equal(rows[0].running_balance_minor, 15000);
  assert.equal(rows[1].running_balance_minor, 12500);
  assert.deepEqual(pure.computeRunningBalance(null), []);
});

test("summariseTrialBalance balances when debits equal credits", () => {
  const summary = pure.summariseTrialBalance([
    { account_id: 1, account_code: "1110", debit_minor: 10000, credit_minor: 0 },
    { account_id: 2, account_code: "3110", debit_minor: 0, credit_minor: 10000 },
  ]);
  assert.equal(summary.totalDebitMinor, 10000);
  assert.equal(summary.totalCreditMinor, 10000);
  assert.equal(summary.differenceMinor, 0);
  assert.equal(summary.balanced, true);

  const skew = pure.summariseTrialBalance([
    { account_id: 1, debit_minor: 500, credit_minor: 0 },
  ]);
  assert.equal(skew.balanced, false);
  assert.equal(skew.differenceMinor, 500);
});

test("computeProfitAndLoss nets income against expense", () => {
  const pnl = pure.computeProfitAndLoss({
    income: [{ amount_minor: 100000 }, { amount_minor: 50000 }],
    expense: [{ amount_minor: 40000 }],
    previousIncome: [{ amount_minor: 100000 }],
    previousExpense: [{ amount_minor: 60000 }],
  });
  assert.equal(pnl.income_minor, 150000);
  assert.equal(pnl.expense_minor, 40000);
  assert.equal(pnl.net_profit_minor, 110000);
  assert.equal(pnl.previous_net_profit_minor, 40000);
});

test("computeBalanceSheet folds earnings into equity", () => {
  const sheet = pure.computeBalanceSheet({
    assets: [{ amount_minor: 200000 }],
    liabilities: [{ amount_minor: 50000 }],
    equity: [{ amount_minor: 100000 }],
    income: [{ amount_minor: 80000 }],
    expense: [{ amount_minor: 30000 }],
  });
  assert.equal(sheet.assets_minor, 200000);
  assert.equal(sheet.current_earnings_minor, 50000);
  assert.equal(sheet.total_equity_minor, 150000);
  assert.equal(sheet.liabilities_and_equity_minor, 200000);
  assert.equal(sheet.balanced, true);
});

test("computeCashFlow sums operating, investing and financing", () => {
  const flow = pure.computeCashFlow({
    netIncomeMinor: 100000,
    depreciationMinor: 10000,
    workingCapitalMinor: -5000,
    investingMinor: -30000,
    financingMinor: 20000,
  });
  assert.equal(flow.operating_minor, 105000);
  assert.equal(flow.net_change_minor, 95000);
});

test("summariseAgeing buckets by due date", () => {
  const out = pure.summariseAgeing(
    [
      { amount_minor: 10000, due_date: "2026-01-01" },
      { amount_minor: 20000, due_date: "2025-12-20" },
    ],
    new Date(2026, 0, 1)
  );
  assert.equal(out.total_minor, 30000);
  assert.equal(out.rows[0].bucket, "current");
  assert.equal(out.rows[1].bucket, "30");
  assert.equal(typeof out.buckets, "object");
});

test("summariseExpenses groups by category and totals", () => {
  const out = pure.summariseExpenses([
    { category: "Food", amount_minor: 5000 },
    { category: "Food", amount_minor: 2500 },
    { amount_minor: 1000 },
  ]);
  assert.equal(out.total_minor, 8500);
  assert.equal(out.count, 3);
  const food = out.by_category.find((c) => c.category === "Food");
  assert.equal(food.amount_minor, 7500);
});

test("toMajor converts minor units to major units", () => {
  assert.equal(pure.toMajor(10000), 100);
  assert.equal(pure.toMajor(12345), 123.45);
  assert.equal(pure.toMajor(0), 0);
});
