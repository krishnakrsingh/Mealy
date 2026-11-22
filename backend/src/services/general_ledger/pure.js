/**
 * PURE general-ledger logic.
 *
 * This module NEVER touches the database. It holds every pure statement
 * calculation — running balance, trial balance, profit & loss, balance
 * sheet, cash flow, ageing buckets, expense summary — operating entirely
 * on integer minor units.
 *
 * The SQL-backed queries live in the facade (`general_ledger.service.js`),
 * which requires this module and re-exports its helpers. This file only
 * requires `utils/money`, so it cannot form a circular require with the
 * facade or with `accounting.service.js`.
 */

const money = require("../../utils/money");

/**
 * Normalise the result of a query into plain rows.
 *
 * A pooled connection returns `[rows, fields]`, the shared pool returns the
 * rows array. Both are accepted.
 *
 * @param {*} result
 * @returns {Array<object>}
 */
function normaliseRows(result) {
  if (!Array.isArray(result)) return [];
  if (result.length === 2 && Array.isArray(result[1])) return result[0];
  return result;
}

/**
 * Sum the `amount_minor` of a list of rows, in integer minor units.
 * Shared by the profit & loss and balance sheet builders.
 *
 * @param {Array<object>} rows
 * @returns {number}
 */
function sumOf(rows) {
  return (Array.isArray(rows) ? rows : []).reduce(
    (sum, row) => sum + Math.round(Number(row.amount_minor) || 0),
    0
  );
}

/** The ageing buckets used by the receivable / payable reports. */
const AGEING_BUCKETS = ["current", "30", "60", "90", "120+"];

/**
 * The ageing bucket of an overdue amount.
 *
 * @param {number} daysOverdue days past the due date (negative when not yet due)
 * @returns {string} one of AGEING_BUCKETS
 */
function ageingBucket(daysOverdue) {
  const days = Number(daysOverdue) || 0;
  if (days <= 0) return "current";
  if (days <= 30) return "30";
  if (days <= 60) return "60";
  if (days <= 90) return "90";
  return "120+";
}

/**
 * The number of days between two dates (`to` - `from`), in whole days.
 * @param {Date|string} from
 * @param {Date|string} to
 * @returns {number}
 */
function daysBetween(from, to) {
  const start = from instanceof Date ? from : new Date(from);
  const end = to instanceof Date ? to : new Date(to);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 0;
  return Math.round((end.getTime() - start.getTime()) / 86400000);
}

/**
 * Attach a running balance to a list of ledger rows.
 *
 * @param {Array<object>} rows rows with `debit` / `credit` in minor units
 * @param {number} [openingBalanceMinor]
 * @returns {Array<object>} the rows with a `running_balance_minor`
 */
function computeRunningBalance(rows, openingBalanceMinor = 0) {
  let running = Math.round(Number(openingBalanceMinor) || 0);
  return (Array.isArray(rows) ? rows : []).map((row) => {
    const debit = Math.round(Number(row.debit_minor) || 0);
    const credit = Math.round(Number(row.credit_minor) || 0);
    running += debit - credit;
    return { ...row, running_balance_minor: running };
  });
}

/**
 * Summarise a trial balance.
 *
 * The trial balance MUST sum to zero: every posted journal entry is balanced,
 * so the total debits equal the total credits. A non-zero difference means
 * the ledger is corrupt and is reported as an error.
 *
 * @param {Array<object>} rows ledger rows with `debit_minor` / `credit_minor`
 * @returns {{accounts:Array<object>, totalDebitMinor:number, totalCreditMinor:number, differenceMinor:number, balanced:boolean}}
 */
function summariseTrialBalance(rows) {
  const accounts = new Map();

  for (const row of Array.isArray(rows) ? rows : []) {
    const accountId = Number(row.account_id);
    const debit = Math.round(Number(row.debit_minor) || 0);
    const credit = Math.round(Number(row.credit_minor) || 0);
    const key = String(accountId);

    const bucket = accounts.get(key) || {
      account_id: accountId,
      code: row.account_code || null,
      name: row.account_name || null,
      root_type: row.root_type || null,
      account_type: row.account_type || null,
      debit_minor: 0,
      credit_minor: 0,
    };
    bucket.debit_minor += debit;
    bucket.credit_minor += credit;
    accounts.set(key, bucket);
  }

  const list = [...accounts.values()].map((account) => ({
    ...account,
    balance_minor: account.debit_minor - account.credit_minor,
  }));

  const totalDebitMinor = list.reduce((sum, account) => sum + account.debit_minor, 0);
  const totalCreditMinor = list.reduce((sum, account) => sum + account.credit_minor, 0);

  return {
    accounts: list,
    totalDebitMinor,
    totalCreditMinor,
    differenceMinor: totalDebitMinor - totalCreditMinor,
    balanced: totalDebitMinor === totalCreditMinor,
  };
}

/**
 * The profit & loss of a period, with the previous period for comparison.
 *
 * @param {{income:Array<object>, expense:Array<object>, previousIncome?:Array<object>, previousExpense?:Array<object>}} input
 */
function computeProfitAndLoss(input = {}) {
  const incomeMinor = sumOf(input.income);
  const expenseMinor = sumOf(input.expense);
  const previousIncomeMinor = sumOf(input.previousIncome);
  const previousExpenseMinor = sumOf(input.previousExpense);

  return {
    income_minor: incomeMinor,
    expense_minor: expenseMinor,
    net_profit_minor: incomeMinor - expenseMinor,
    previous_income_minor: previousIncomeMinor,
    previous_expense_minor: previousExpenseMinor,
    previous_net_profit_minor: previousIncomeMinor - previousExpenseMinor,
  };
}

/**
 * The balance sheet: assets on one side, liabilities and equity on the other.
 *
 * @param {{assets:Array<object>, liabilities:Array<object>, equity:Array<object>, income?:Array<object>, expense?:Array<object>}} input
 */
function computeBalanceSheet(input = {}) {
  const assetsMinor = sumOf(input.assets);
  const liabilitiesMinor = sumOf(input.liabilities);
  const equityMinor = sumOf(input.equity);
  const incomeMinor = sumOf(input.income);
  const expenseMinor = sumOf(input.expense);

  /* the profit of the period belongs to equity */
  const currentEarningsMinor = incomeMinor - expenseMinor;
  const equityWithEarningsMinor = equityMinor + currentEarningsMinor;

  return {
    assets_minor: assetsMinor,
    liabilities_minor: liabilitiesMinor,
    equity_minor: equityMinor,
    current_earnings_minor: currentEarningsMinor,
    total_equity_minor: equityWithEarningsMinor,
    liabilities_and_equity_minor: liabilitiesMinor + equityWithEarningsMinor,
    difference_minor: assetsMinor - (liabilitiesMinor + equityWithEarningsMinor),
    balanced: assetsMinor === liabilitiesMinor + equityWithEarningsMinor,
  };
}

/**
 * The cash flow statement (indirect method).
 *
 * @param {{netIncomeMinor:number, depreciationMinor?:number, workingCapitalMinor?:number,
 *          investingMinor?:number, financingMinor?:number}} input
 */
function computeCashFlow(input = {}) {
  const netIncomeMinor = Math.round(Number(input.netIncomeMinor) || 0);
  const depreciationMinor = Math.round(Number(input.depreciationMinor) || 0);
  const workingCapitalMinor = Math.round(Number(input.workingCapitalMinor) || 0);
  const investingMinor = Math.round(Number(input.investingMinor) || 0);
  const financingMinor = Math.round(Number(input.financingMinor) || 0);

  const operatingMinor = netIncomeMinor + depreciationMinor + workingCapitalMinor;

  return {
    net_income_minor: netIncomeMinor,
    depreciation_minor: depreciationMinor,
    working_capital_minor: workingCapitalMinor,
    operating_minor: operatingMinor,
    investing_minor: investingMinor,
    financing_minor: financingMinor,
    net_change_minor: operatingMinor + investingMinor + financingMinor,
  };
}

/**
 * Bucket a list of receivables / payables into the ageing buckets.
 *
 * @param {Array<object>} rows rows with `amount_minor` and `due_date`
 * @param {Date|string} asOf
 * @returns {{buckets:Object<string,number>, total_minor:number, rows:Array<object>}}
 */
function summariseAgeing(rows, asOf) {
  const reference = asOf instanceof Date ? asOf : new Date(asOf || new Date());
  const buckets = {};
  for (const bucket of AGEING_BUCKETS) buckets[bucket] = 0;

  const enriched = (Array.isArray(rows) ? rows : []).map((row) => {
    const amountMinor = Math.round(Number(row.amount_minor) || 0);
    const dueDate = row.due_date ? new Date(row.due_date) : null;
    const overdueDays = dueDate && !Number.isNaN(dueDate.getTime())
      ? daysBetween(dueDate, reference)
      : 0;
    const bucket = ageingBucket(overdueDays);
    buckets[bucket] += amountMinor;
    return { ...row, amount_minor: amountMinor, overdue_days: overdueDays, bucket };
  });

  return {
    buckets,
    total_minor: enriched.reduce((sum, row) => sum + row.amount_minor, 0),
    rows: enriched,
  };
}

/**
 * Summarise the expenses of a period.
 * @param {Array<object>} rows rows with `amount_minor`
 */
function summariseExpenses(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const totalMinor = list.reduce((sum, row) => sum + Math.round(Number(row.amount_minor) || 0), 0);
  const byCategory = new Map();

  for (const row of list) {
    const key = String(row.category || "Uncategorised");
    byCategory.set(key, (byCategory.get(key) || 0) + Math.round(Number(row.amount_minor) || 0));
  }

  return {
    total_minor: totalMinor,
    count: list.length,
    by_category: [...byCategory.entries()].map(([category, amount_minor]) => ({
      category,
      amount_minor,
    })),
  };
}

/**
 * Convert a minor-unit amount to the major-unit number the report envelope
 * expects.
 * @param {number} minor
 */
function toMajor(minor) {
  return money.toMajor(minor || 0);
}

module.exports = {
  AGEING_BUCKETS,
  normaliseRows,
  ageingBucket,
  daysBetween,
  computeRunningBalance,
  summariseTrialBalance,
  computeProfitAndLoss,
  computeBalanceSheet,
  computeCashFlow,
  summariseAgeing,
  summariseExpenses,
  toMajor,
};
