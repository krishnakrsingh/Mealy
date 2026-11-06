/**
 * Profit & loss and the revenue reconciliation.
 *
 * The ledger is the book of record: the revenue of the general ledger must
 * reconcile with the invoice totals of the same period.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const ledger = require("../../src/services/general_ledger.service");

/**
 * A ledger row as the service reads it from the database.
 *
 * The `debit` and `credit` columns are DECIMAL major units, exactly like the
 * database stores them.
 */
function ledgerRow(accountId, code, name, rootType, debit, credit) {
  return {
    id: accountId,
    journal_entry_id: accountId,
    account_id: accountId,
    entry_date: "2026-10-05",
    period: "2026-10",
    description: "test",
    memo: "test",
    reference: null,
    debit,
    credit,
    running_balance: debit - credit,
    outlet_id: null,
    party_type: null,
    party_id: null,
    source_type: "manual",
    source_id: null,
    account_code: code,
    account_name: name,
    root_type: rootType,
    account_type: null,
  };
}

/**
 * An executor that answers with the given ledger rows and invoice totals.
 *
 * @param {Array<object>} rows
 * @param {object} invoices
 */
function createExecutor(rows, invoices) {
  return {
    async query(sql, params = []) {
      const text = String(sql);
      if (/FROM invoices/i.test(text)) return [invoices];
      /* the revenue reconciliation groups the income accounts */
      if (/GROUP BY coa\.code/i.test(text)) {
        return rows.filter((row) => row.root_type === "Income");
      }
      if (/FROM gl_entries/i.test(text)) return rows;
      return [];
    },
  };
}

const SALES_ROW = ledgerRow(2, "4100", "Food Sales", "Income", 0, 1000);
const CASH_ROW = ledgerRow(1, "1110", "Cash in Hand", "Asset", 1000, 0);

test("the profit and loss reads the revenue and the expenses of the period", async () => {
  const executor = createExecutor([CASH_ROW, SALES_ROW], {
    invoice_count: 3,
    invoice_total: 1000,
    invoice_net_total: 900,
    invoice_tax_total: 100,
  });

  const profit = await ledger.getProfitAndLoss(executor, 7, {
    from: "2026-10-01",
    to: "2026-10-31",
    compareFrom: "2026-09-01",
    compareTo: "2026-09-30",
  });

  assert.equal(profit.totals.income, 1000);
  assert.equal(profit.totals.expense, 0);
  assert.equal(profit.totals.net_profit, 1000);
  assert.equal(profit.totals.net_profit_minor, 100000);
});

test("the revenue of the ledger reconciles with the invoice totals", async () => {
  const executor = createExecutor([CASH_ROW, SALES_ROW], {
    invoice_count: 3,
    invoice_total: 1000,
    invoice_net_total: 900,
    invoice_tax_total: 100,
  });

  const reconciliation = await ledger.getRevenueReconciliation(executor, 7, {
    from: "2026-10-01",
    to: "2026-10-31",
  });

  assert.equal(reconciliation.ledger_revenue, 1000);
  assert.equal(reconciliation.invoice_total, 1000);
  assert.equal(reconciliation.difference, 0);
  assert.equal(reconciliation.reconciled, true);
  assert.equal(reconciliation.invoice_count, 3);
});

test("a missing posting is reported as a difference", async () => {
  const executor = createExecutor([CASH_ROW, SALES_ROW], {
    invoice_count: 4,
    invoice_total: 1200,
    invoice_net_total: 1100,
    invoice_tax_total: 100,
  });

  const reconciliation = await ledger.getRevenueReconciliation(executor, 7, {
    from: "2026-10-01",
    to: "2026-10-31",
  });

  assert.equal(reconciliation.ledger_revenue, 1000);
  assert.equal(reconciliation.invoice_total, 1200);
  assert.equal(reconciliation.difference, -200);
  assert.equal(reconciliation.reconciled, false);
});

test("the trial balance of a reconciled book sums to zero", async () => {
  const executor = createExecutor([CASH_ROW, SALES_ROW], {
    invoice_count: 3,
    invoice_total: 1000,
    invoice_net_total: 900,
    invoice_tax_total: 100,
  });

  const trial = await ledger.getTrialBalance(executor, 7, { asOf: "2026-10-31" });

  assert.equal(trial.total_debit, 1000);
  assert.equal(trial.total_credit, 1000);
  assert.equal(trial.difference, 0);
  assert.equal(trial.balanced, true);
});

test("the balance sheet of a reconciled book balances", async () => {
  const executor = createExecutor([CASH_ROW, SALES_ROW], {
    invoice_count: 3,
    invoice_total: 1000,
    invoice_net_total: 900,
    invoice_tax_total: 100,
  });

  const sheet = await ledger.getBalanceSheet(executor, 7, { asOf: "2026-10-31" });

  assert.equal(sheet.totals.assets, 1000);
  assert.equal(sheet.totals.current_earnings, 1000);
  assert.equal(sheet.totals.total_equity, 1000);
  assert.equal(sheet.totals.difference, 0);
  assert.equal(sheet.totals.balanced, true);
});

test("the profit and loss of the comparison period is reported next to the current one", () => {
  const totals = ledger.computeProfitAndLoss({
    income: [{ amount_minor: 100000 }],
    expense: [{ amount_minor: 40000 }],
    previousIncome: [{ amount_minor: 80000 }],
    previousExpense: [{ amount_minor: 30000 }],
  });

  assert.equal(totals.net_profit_minor, 60000);
  assert.equal(totals.previous_net_profit_minor, 50000);
});
