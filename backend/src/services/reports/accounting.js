const {
  money,
  query,
  makeReport,
  getFilterCondition,
  getInvoiceTotals,
  getOrderTotals,
  getTopSellingItems,
  getPaymentRows,
  classifyMenuItem,
  recommendHeadcount,
  computeRetentionMetrics,
} = require("./shared");

const accountingLedger = require("../general_ledger.service");
const accountingAuditService = require("../accounting_audit.service");
const budgetService = require("../budget.service");
const forecast = require("../forecast.service");
const moneyLib = require("../../utils/money");

/**
 * The date range of an accounting report.
 * @param {string} type
 * @param {string} from
 * @param {string} to
 */
const getAccountingRange = (type, from, to) => {
  if (type === "custom" && from && to) {
    return { from: String(from).slice(0, 10), to: String(to).slice(0, 10) };
  }
  const now = new Date();
  if (type === "today") {
    const day = now.toISOString().slice(0, 10);
    return { from: day, to: day };
  }
  if (type === "last_month") {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
    return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
  }
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0));
  return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
};

/**
 * The period right before the range, of the same length.
 * @param {{from:string, to:string}} range
 */
const getPreviousRange = (range) => {
  const from = new Date(`${range.from}T00:00:00Z`);
  const to = new Date(`${range.to}T00:00:00Z`);
  const days = Math.round((to.getTime() - from.getTime()) / 86400000) + 1;
  const previousTo = new Date(from.getTime());
  previousTo.setUTCDate(previousTo.getUTCDate() - 1);
  const previousFrom = new Date(previousTo.getTime());
  previousFrom.setUTCDate(previousFrom.getUTCDate() - (days - 1));
  return {
    from: previousFrom.toISOString().slice(0, 10),
    to: previousTo.toISOString().slice(0, 10),
  };
};

/**
 * The executor the accounting services expect.
 * @param {object} conn
 */
const accountingExecutor = (conn) => ({
  query: (sql, params) => query(conn, sql, params),
});

/** Trial balance â€” the ledger must sum to zero. */
const getTrialBalanceReport = async (conn, type, from, to, tenantId, currency, store) => {
  const range = getAccountingRange(type, from, to);
  const trial = await accountingLedger.getTrialBalance(accountingExecutor(conn), tenantId, {
    asOf: range.to,
  });

  return makeReport({
    reportId: "trial-balance",
    currency,
    store,
    type,
    from: range.from,
    to: range.to,
    summary: [
      { label: "Total Debit", value: trial.total_debit, type: "money" },
      { label: "Total Credit", value: trial.total_credit, type: "money" },
      { label: "Difference", value: trial.difference, type: "money" },
    ],
    tables: [
      {
        title: "Trial Balance",
        columns: [
          { key: "account_code", label: "Code" },
          { key: "account_name", label: "Account" },
          { key: "root_type", label: "Group" },
          { key: "debit", label: "Debit", type: "money" },
          { key: "credit", label: "Credit", type: "money" },
          { key: "balance", label: "Balance", type: "money" },
        ],
        rows: trial.accounts,
      },
    ],
    charts: [{ type: "bar", title: "Trial Balance", data: trial.accounts }],
  });
};

/** Profit & loss with the comparison period and the revenue reconciliation. */
const getProfitLossReport = async (conn, type, from, to, tenantId, currency, store) => {
  const range = getAccountingRange(type, from, to);
  const previous = getPreviousRange(range);
  const executor = accountingExecutor(conn);

  const profit = await accountingLedger.getProfitAndLoss(executor, tenantId, {
    from: range.from,
    to: range.to,
    compareFrom: previous.from,
    compareTo: previous.to,
  });
  const reconciliation = await accountingLedger.getRevenueReconciliation(executor, tenantId, range);

  const comparison = [
    {
      metric: "Income",
      current: profit.totals.income,
      previous: profit.totals.previous_income,
    },
    {
      metric: "Expenses",
      current: profit.totals.expense,
      previous: profit.totals.previous_expense,
    },
    {
      metric: "Net Profit",
      current: profit.totals.net_profit,
      previous: profit.totals.previous_net_profit,
    },
  ];

  return makeReport({
    reportId: "profit-loss",
    currency,
    store,
    type,
    from: range.from,
    to: range.to,
    summary: [
      { label: "Income", value: profit.totals.income, type: "money" },
      { label: "Expenses", value: profit.totals.expense, type: "money" },
      { label: "Net Profit", value: profit.totals.net_profit, type: "money" },
      { label: "Previous Net Profit", value: profit.totals.previous_net_profit, type: "money" },
    ],
    tables: [
      {
        title: "Income",
        columns: [
          { key: "code", label: "Code" },
          { key: "name", label: "Account" },
          { key: "amount", label: "Amount", type: "money" },
        ],
        rows: profit.income,
      },
      {
        title: "Expenses",
        columns: [
          { key: "code", label: "Code" },
          { key: "name", label: "Account" },
          { key: "amount", label: "Amount", type: "money" },
        ],
        rows: profit.expense,
      },
      {
        title: "Period Comparison",
        columns: [
          { key: "metric", label: "Metric" },
          { key: "current", label: "Current", type: "money" },
          { key: "previous", label: "Previous", type: "money" },
        ],
        rows: comparison,
      },
      {
        title: "Revenue Reconciliation",
        columns: [
          { key: "account_code", label: "Code" },
          { key: "account_name", label: "Account" },
          { key: "revenue", label: "Ledger Revenue", type: "money" },
        ],
        rows: reconciliation.accounts,
      },
    ],
    charts: [{ type: "bar", title: "Income vs Expenses", data: profit.income }],
  });
};

/** Balance sheet. */
const getBalanceSheetReport = async (conn, type, from, to, tenantId, currency, store) => {
  const range = getAccountingRange(type, from, to);
  const sheet = await accountingLedger.getBalanceSheet(accountingExecutor(conn), tenantId, {
    asOf: range.to,
  });

  return makeReport({
    reportId: "balance-sheet",
    currency,
    store,
    type,
    from: range.from,
    to: range.to,
    summary: [
      { label: "Assets", value: sheet.totals.assets, type: "money" },
      { label: "Liabilities", value: sheet.totals.liabilities, type: "money" },
      { label: "Total Equity", value: sheet.totals.total_equity, type: "money" },
      { label: "Difference", value: sheet.totals.difference, type: "money" },
    ],
    tables: [
      {
        title: "Assets",
        columns: [
          { key: "code", label: "Code" },
          { key: "name", label: "Account" },
          { key: "amount", label: "Amount", type: "money" },
        ],
        rows: sheet.assets,
      },
      {
        title: "Liabilities",
        columns: [
          { key: "code", label: "Code" },
          { key: "name", label: "Account" },
          { key: "amount", label: "Amount", type: "money" },
        ],
        rows: sheet.liabilities,
      },
      {
        title: "Equity",
        columns: [
          { key: "code", label: "Code" },
          { key: "name", label: "Account" },
          { key: "amount", label: "Amount", type: "money" },
        ],
        rows: sheet.equity,
      },
    ],
    charts: [{ type: "bar", title: "Assets", data: sheet.assets }],
  });
};

/** Cash flow statement (indirect method). */
const getCashFlowReport = async (conn, type, from, to, tenantId, currency, store) => {
  const range = getAccountingRange(type, from, to);
  const flow = await accountingLedger.getCashFlow(accountingExecutor(conn), tenantId, range);

  const rows = [
    { item: "Net Profit", amount: flow.net_income },
    { item: "Depreciation", amount: flow.depreciation },
    { item: "Working Capital Changes", amount: flow.working_capital },
    { item: "Cash from Operating Activities", amount: flow.operating },
    { item: "Cash from Investing Activities", amount: flow.investing },
    { item: "Cash from Financing Activities", amount: flow.financing },
    { item: "Net Change in Cash", amount: flow.net_change },
  ];

  return makeReport({
    reportId: "cash-flow",
    currency,
    store,
    type,
    from: range.from,
    to: range.to,
    summary: [
      { label: "Operating", value: flow.operating, type: "money" },
      { label: "Investing", value: flow.investing, type: "money" },
      { label: "Financing", value: flow.financing, type: "money" },
      { label: "Net Change", value: flow.net_change, type: "money" },
    ],
    tables: [
      {
        title: "Cash Flow Statement",
        columns: [
          { key: "item", label: "Item" },
          { key: "amount", label: "Amount", type: "money" },
        ],
        rows,
      },
    ],
    charts: [{ type: "bar", title: "Cash Flow", data: rows }],
  });
};

/** Day book â€” every posting of the period, grouped by day. */
const getDayBookReport = async (conn, type, from, to, tenantId, currency, store) => {
  const range = getAccountingRange(type, from, to);
  const days = await accountingLedger.getDayBook(accountingExecutor(conn), tenantId, range);

  return makeReport({
    reportId: "day-book",
    currency,
    store,
    type,
    from: range.from,
    to: range.to,
    summary: [
      {
        label: "Total Debit",
        value: days.reduce((sum, day) => sum + Number(day.debit || 0), 0),
        type: "money",
      },
      {
        label: "Total Credit",
        value: days.reduce((sum, day) => sum + Number(day.credit || 0), 0),
        type: "money",
      },
      { label: "Days", value: days.length, type: "number" },
    ],
    tables: [
      {
        title: "Day Book",
        columns: [
          { key: "date", label: "Date", type: "date" },
          { key: "debit", label: "Debit", type: "money" },
          { key: "credit", label: "Credit", type: "money" },
          { key: "difference", label: "Difference", type: "money" },
        ],
        rows: days,
      },
    ],
    charts: [{ type: "line", title: "Daily Movement", data: days }],
  });
};

/** General ledger â€” every posting with the running balance of its account. */
const getGeneralLedgerReport = async (conn, type, from, to, tenantId, currency, store) => {
  const range = getAccountingRange(type, from, to);
  const executor = accountingExecutor(conn);
  const rows = await accountingLedger.selectLedgerRows(executor, tenantId, range);

  const running = new Map();
  const enriched = rows.map((row) => {
    const previous = running.get(row.account_id) || 0;
    const next = previous + row.debit_minor - row.credit_minor;
    running.set(row.account_id, next);
    return {
      entry_date: row.entry_date,
      account_code: row.account_code,
      account_name: row.account_name,
      description: row.description,
      reference: row.reference,
      debit: moneyLib.toMajor(row.debit_minor),
      credit: moneyLib.toMajor(row.credit_minor),
      running_balance: moneyLib.toMajor(next),
    };
  });

  return makeReport({
    reportId: "general-ledger",
    currency,
    store,
    type,
    from: range.from,
    to: range.to,
    summary: [
      { label: "Postings", value: enriched.length, type: "number" },
      {
        label: "Total Debit",
        value: enriched.reduce((sum, row) => sum + Number(row.debit || 0), 0),
        type: "money",
      },
      {
        label: "Total Credit",
        value: enriched.reduce((sum, row) => sum + Number(row.credit || 0), 0),
        type: "money",
      },
    ],
    tables: [
      {
        title: "General Ledger",
        columns: [
          { key: "entry_date", label: "Date", type: "date" },
          { key: "account_code", label: "Code" },
          { key: "account_name", label: "Account" },
          { key: "description", label: "Description" },
          { key: "debit", label: "Debit", type: "money" },
          { key: "credit", label: "Credit", type: "money" },
          { key: "running_balance", label: "Balance", type: "money" },
        ],
        rows: enriched,
      },
    ],
    charts: [{ type: "line", title: "Ledger Movement", data: enriched }],
  });
};

/** Accounts receivable ageing. */
const getAgedReceivablesReport = async (conn, type, from, to, tenantId, currency, store) => {
  const range = getAccountingRange(type, from, to);
  const ageing = await accountingLedger.getAgedReceivables(accountingExecutor(conn), tenantId, {
    asOf: range.to,
  });

  const buckets = accountingLedger.AGEING_BUCKETS.map((bucket) => ({
    bucket,
    amount: Number(ageing.buckets[bucket] || 0),
  }));

  return makeReport({
    reportId: "aged-receivables",
    currency,
    store,
    type,
    from: range.from,
    to: range.to,
    summary: [
      { label: "Total Receivable", value: ageing.total, type: "money" },
      ...buckets.map((row) => ({ label: `Bucket ${row.bucket}`, value: row.amount, type: "money" })),
    ],
    tables: [
      {
        title: "Receivable Ageing",
        columns: [
          { key: "reference_no", label: "Invoice" },
          { key: "party_name", label: "Customer" },
          { key: "due_date", label: "Due Date", type: "date" },
          { key: "overdue_days", label: "Days Overdue", type: "number" },
          { key: "bucket", label: "Bucket" },
          { key: "outstanding", label: "Outstanding", type: "money" },
        ],
        rows: ageing.rows,
      },
      {
        title: "Ageing Buckets",
        columns: [
          { key: "bucket", label: "Bucket" },
          { key: "amount", label: "Amount", type: "money" },
        ],
        rows: buckets,
      },
    ],
    charts: [{ type: "bar", title: "Receivable Ageing", data: buckets }],
  });
};

/** Accounts payable ageing. */
const getAgedPayablesReport = async (conn, type, from, to, tenantId, currency, store) => {
  const range = getAccountingRange(type, from, to);
  const ageing = await accountingLedger.getAgedPayables(accountingExecutor(conn), tenantId, {
    asOf: range.to,
  });

  const buckets = accountingLedger.AGEING_BUCKETS.map((bucket) => ({
    bucket,
    amount: Number(ageing.buckets[bucket] || 0),
  }));

  return makeReport({
    reportId: "aged-payables",
    currency,
    store,
    type,
    from: range.from,
    to: range.to,
    summary: [
      { label: "Total Payable", value: ageing.total, type: "money" },
      ...buckets.map((row) => ({ label: `Bucket ${row.bucket}`, value: row.amount, type: "money" })),
    ],
    tables: [
      {
        title: "Payable Ageing",
        columns: [
          { key: "reference_no", label: "Bill" },
          { key: "party_name", label: "Supplier" },
          { key: "due_date", label: "Due Date", type: "date" },
          { key: "overdue_days", label: "Days Overdue", type: "number" },
          { key: "bucket", label: "Bucket" },
          { key: "outstanding", label: "Outstanding", type: "money" },
        ],
        rows: ageing.rows,
      },
      {
        title: "Ageing Buckets",
        columns: [
          { key: "bucket", label: "Bucket" },
          { key: "amount", label: "Amount", type: "money" },
        ],
        rows: buckets,
      },
    ],
    charts: [{ type: "bar", title: "Payable Ageing", data: buckets }],
  });
};

/** Expense report. */
const getExpenseReport = async (conn, type, from, to, tenantId, currency, store) => {
  const range = getAccountingRange(type, from, to);
  const expenses = await accountingLedger.getExpenseReport(accountingExecutor(conn), tenantId, range);

  return makeReport({
    reportId: "expense-report",
    currency,
    store,
    type,
    from: range.from,
    to: range.to,
    summary: [
      { label: "Total Expenses", value: expenses.total, type: "money" },
      { label: "Entries", value: expenses.count, type: "number" },
      { label: "Categories", value: expenses.by_category.length, type: "number" },
    ],
    tables: [
      {
        title: "Expenses",
        columns: [
          { key: "expense_date", label: "Date", type: "date" },
          { key: "category", label: "Category" },
          { key: "description", label: "Description" },
          { key: "vendor", label: "Vendor" },
          { key: "payment_method", label: "Payment" },
          { key: "amount", label: "Amount", type: "money" },
        ],
        rows: expenses.rows,
      },
      {
        title: "Expenses by Category",
        columns: [
          { key: "category", label: "Category" },
          { key: "amount", label: "Amount", type: "money" },
        ],
        rows: expenses.by_category,
      },
    ],
    charts: [{ type: "bar", title: "Expenses by Category", data: expenses.by_category }],
  });
};

/** Accounting audit â€” the integrity checks of the books. */
const getAccountingAuditReport = async (conn, type, from, to, tenantId, currency, store) => {
  const range = getAccountingRange(type, from, to);
  const executor = accountingExecutor(conn);
  const audit = await accountingAuditService.runAudit(executor, tenantId, { from: range.from, to: range.to });

  return makeReport({
    reportId: "accounting-audit",
    currency,
    store,
    type,
    from: range.from,
    to: range.to,
    summary: [
      { label: "Findings", value: audit.summary.total, type: "number" },
      { label: "Errors", value: audit.summary.by_severity.error || 0, type: "number" },
      { label: "Warnings", value: audit.summary.by_severity.warning || 0, type: "number" },
      { label: "Integrity", value: audit.summary.passed ? "Passed" : "Failed" },
    ],
    tables: [
      {
        title: "Audit Findings",
        columns: [
          { key: "check_type", label: "Check" },
          { key: "severity", label: "Severity" },
          { key: "entity_type", label: "Entity" },
          { key: "entity_id", label: "Id" },
          { key: "message", label: "Finding" },
        ],
        rows: audit.findings,
      },
    ],
    charts: [],
  });
};

/** Cash settlement audit â€” every cash session with its variance. */
const getCashSettlementAuditReport = async (conn, type, from, to, tenantId, currency, store) => {
  const range = getAccountingRange(type, from, to);
  const settlement = await accountingAuditService.getCashSettlementAudit(
    accountingExecutor(conn),
    tenantId,
    range
  );

  return makeReport({
    reportId: "cash-settlement-audit",
    currency,
    store,
    type,
    from: range.from,
    to: range.to,
    summary: [
      { label: "Cash Sessions", value: settlement.sessions, type: "number" },
      { label: "Total Variance", value: settlement.total_variance, type: "money" },
    ],
    tables: [
      {
        title: "Cash Sessions",
        columns: [
          { key: "opened_at", label: "Opened", type: "datetime" },
          { key: "username", label: "Cashier" },
          { key: "outlet_name", label: "Outlet" },
          { key: "expected_amount", label: "Expected", type: "money" },
          { key: "actual_amount", label: "Actual", type: "money" },
          { key: "variance_amount", label: "Variance", type: "money" },
          { key: "approver", label: "Approver" },
        ],
        rows: settlement.rows,
      },
    ],
    charts: [{ type: "bar", title: "Cash Variance", data: settlement.rows }],
  });
};

/** Budget versus actual. */
const getBudgetVsActualReport = async (conn, type, from, to, tenantId, currency, store) => {
  const range = getAccountingRange(type, from, to);
  const comparison = await budgetService.getBudgetVsActual(
    accountingExecutor(conn),
    tenantId,
    range
  );

  return makeReport({
    reportId: "budget-vs-actual",
    currency,
    store,
    type,
    from: range.from,
    to: range.to,
    summary: [
      { label: "Planned", value: comparison.total_planned, type: "money" },
      { label: "Actual", value: comparison.total_actual, type: "money" },
      {
        label: "Variance",
        value: Number(comparison.total_planned || 0) - Number(comparison.total_actual || 0),
        type: "money",
      },
    ],
    tables: [
      {
        title: "Budget vs Actual",
        columns: [
          { key: "budget_name", label: "Budget" },
          { key: "account_code", label: "Code" },
          { key: "account_name", label: "Account" },
          { key: "control_action", label: "Control" },
          { key: "planned", label: "Planned", type: "money" },
          { key: "actual", label: "Actual", type: "money" },
          { key: "variance", label: "Variance", type: "money" },
          { key: "usage_percent", label: "Usage %", type: "number" },
        ],
        rows: comparison.rows,
      },
    ],
    charts: [{ type: "bar", title: "Budget vs Actual", data: comparison.rows }],
  });
};

/**
 * Kitchen reconciliation variance (pure): theoretical consumption (recipes x
 * items sold) vs actual usage (stock movements) per item, with a variance
 * percent and cost.
 *
 * @param {Array<{inventory_item_id:number, item:string, unit:string, theoretical_quantity:number}>} theoretical
 * @param {Array<{inventory_item_id:number, actual_quantity:number, unit_cost:number}>} actual
 * @returns {{rows:Array, summary:object}}
 */

module.exports = { accountingLedger, accountingAuditService, budgetService, forecast, moneyLib, getAccountingRange, getPreviousRange, accountingExecutor, getTrialBalanceReport, getProfitLossReport, getBalanceSheetReport, getCashFlowReport, getDayBookReport, getGeneralLedgerReport, getAgedReceivablesReport, getAgedPayablesReport, getExpenseReport, getAccountingAuditReport, getCashSettlementAuditReport, getBudgetVsActualReport };
