/**
 * The trial balance always sums to zero, and the balance sheet balances.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const ledger = require("../../src/services/general_ledger.service");

/**
 * Build the ledger rows of a balanced set of journal entries.
 * @param {Array<object>} entries `[{ account_id, code, name, root_type, debit, credit }]`
 */
function rowsOf(entries) {
  return entries.map((entry) => ({
    account_id: entry.account_id,
    account_code: entry.code,
    account_name: entry.name,
    root_type: entry.root_type,
    account_type: entry.account_type || null,
    debit_minor: entry.debit,
    credit_minor: entry.credit,
  }));
}

test("a balanced ledger sums to zero", () => {
  const rows = rowsOf([
    { account_id: 1, code: "1110", name: "Cash in Hand", root_type: "Asset", debit: 5000, credit: 0 },
    { account_id: 2, code: "4100", name: "Food Sales", root_type: "Income", debit: 0, credit: 5000 },
  ]);

  const summary = ledger.summariseTrialBalance(rows);
  assert.equal(summary.totalDebitMinor, 5000);
  assert.equal(summary.totalCreditMinor, 5000);
  assert.equal(summary.differenceMinor, 0);
  assert.equal(summary.balanced, true);
});

test("an unbalanced ledger is reported as unbalanced", () => {
  const rows = rowsOf([
    { account_id: 1, code: "1110", name: "Cash in Hand", root_type: "Asset", debit: 5000, credit: 0 },
    { account_id: 2, code: "4100", name: "Food Sales", root_type: "Income", debit: 0, credit: 4999 },
  ]);

  const summary = ledger.summariseTrialBalance(rows);
  assert.equal(summary.differenceMinor, 1);
  assert.equal(summary.balanced, false);
});

test("many balanced entries still sum to zero", () => {
  const rows = [];
  for (let index = 1; index <= 250; index += 1) {
    const amount = index * 137;
    rows.push(
      { account_id: 1, code: "1110", name: "Cash", root_type: "Asset", debit: amount, credit: 0 },
      { account_id: 2, code: "4100", name: "Sales", root_type: "Income", debit: 0, credit: amount }
    );
  }

  const summary = ledger.summariseTrialBalance(rows);
  assert.equal(summary.balanced, true);
  assert.equal(summary.differenceMinor, 0);
  assert.equal(summary.accounts.length, 2);
});

test("the running balance of an account follows the postings", () => {
  const rows = rowsOf([
    { account_id: 1, code: "1110", name: "Cash", root_type: "Asset", debit: 1000, credit: 0 },
    { account_id: 1, code: "1110", name: "Cash", root_type: "Asset", debit: 0, credit: 250 },
    { account_id: 1, code: "1110", name: "Cash", root_type: "Asset", debit: 0, credit: 750 },
  ]);

  const withBalance = ledger.computeRunningBalance(rows);
  assert.equal(withBalance[0].running_balance_minor, 1000);
  assert.equal(withBalance[1].running_balance_minor, 750);
  assert.equal(withBalance[2].running_balance_minor, 0);
});

test("the running balance starts at the opening balance", () => {
  const rows = rowsOf([
    { account_id: 1, code: "1110", name: "Cash", root_type: "Asset", debit: 100, credit: 0 },
  ]);

  const withBalance = ledger.computeRunningBalance(rows, 900);
  assert.equal(withBalance[0].running_balance_minor, 1000);
});

test("the balance sheet balances when the books balance", () => {
  const sheet = ledger.computeBalanceSheet({
    assets: [{ account_id: 1, amount_minor: 1000 }],
    liabilities: [{ account_id: 3, amount_minor: 400 }],
    equity: [{ account_id: 4, amount_minor: 600 }],
    income: [],
    expense: [],
  });

  assert.equal(sheet.assets_minor, 1000);
  assert.equal(sheet.liabilities_and_equity_minor, 1000);
  assert.equal(sheet.difference_minor, 0);
  assert.equal(sheet.balanced, true);
});

test("the profit of the period belongs to the equity of the balance sheet", () => {
  const sheet = ledger.computeBalanceSheet({
    assets: [{ account_id: 1, amount_minor: 1400 }],
    liabilities: [{ account_id: 3, amount_minor: 0 }],
    equity: [{ account_id: 4, amount_minor: 800 }],
    income: [{ account_id: 2, amount_minor: 1000 }],
    expense: [{ account_id: 5, amount_minor: 400 }],
  });

  assert.equal(sheet.current_earnings_minor, 600);
  assert.equal(sheet.total_equity_minor, 1400);
  assert.equal(sheet.liabilities_and_equity_minor, 1400);
  assert.equal(sheet.balanced, true);
});

test("the cash flow statement adds up", () => {
  const flow = ledger.computeCashFlow({
    netIncomeMinor: 5000,
    depreciationMinor: 1000,
    workingCapitalMinor: -500,
    investingMinor: -2000,
    financingMinor: 1000,
  });

  assert.equal(flow.operating_minor, 5500);
  assert.equal(flow.net_change_minor, 4500);
});

test("the ageing buckets follow the 30/60/90/120 days rule", () => {
  assert.equal(ledger.ageingBucket(0), "current");
  assert.equal(ledger.ageingBucket(-5), "current");
  assert.equal(ledger.ageingBucket(1), "30");
  assert.equal(ledger.ageingBucket(30), "30");
  assert.equal(ledger.ageingBucket(31), "60");
  assert.equal(ledger.ageingBucket(60), "60");
  assert.equal(ledger.ageingBucket(61), "90");
  assert.equal(ledger.ageingBucket(90), "90");
  assert.equal(ledger.ageingBucket(91), "120+");
  assert.equal(ledger.ageingBucket(400), "120+");
});

test("the ageing summary puts every amount in exactly one bucket", () => {
  const rows = [
    { reference_id: 1, amount_minor: 100, due_date: "2026-10-22" },
    { reference_id: 2, amount_minor: 200, due_date: "2026-09-01" },
    { reference_id: 3, amount_minor: 300, due_date: "2026-01-01" },
  ];

  const summary = ledger.summariseAgeing(rows, "2026-10-22");
  const sum = Object.values(summary.buckets).reduce((total, value) => total + value, 0);
  assert.equal(sum, 600);
  assert.equal(summary.total_minor, 600);
  assert.equal(summary.buckets["current"], 100);
});
