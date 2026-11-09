/**
 * General ledger and the financial statements built on top of it.
 *
 * The general ledger (`gl_entries`) holds one row per posted journal line.
 * Every statement in this module is derived from it, so the statements can
 * never disagree with the ledger.
 *
 * All arithmetic happens in INTEGER MINOR UNITS; the conversion to the
 * DECIMAL major units the report envelope expects happens at the very end.
 */

const { AppError } = require("../utils/errors");
const money = require("../utils/money");

/* -------------------------------------------------------------------------- */
/* Executor                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Normalise the result of a query into plain rows.
 *
 * A pooled connection returns `[rows, fields]`, the shared pool returns the
 * rows array. Both are accepted.
 *
 * @param {*} result
 * @returns {Array<object>}
 */
async function run(executor, sql, params = []) {
  return normaliseRows(await executor.query(sql, params));
}

/* -------------------------------------------------------------------------- */
/* Pure helpers (extracted to ./general_ledger/pure)                          */
/* -------------------------------------------------------------------------- */

const {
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
} = require("./general_ledger/pure");

/* -------------------------------------------------------------------------- */
/* Ledger queries                                                               */
/* -------------------------------------------------------------------------- */

/**
 * The ledger rows of a tenant, optionally restricted to an account.
 *
 * @param {object} executor
 * @param {number} tenantId
 * @param {{accountId?:number, from?:string, to?:string, asOf?:string}} [options]
 */
async function selectLedgerRows(executor, tenantId, options = {}) {
  const where = ["gl.tenant_id = ?"];
  const params = [tenantId];

  if (options.accountId) {
    where.push("gl.account_id = ?");
    params.push(options.accountId);
  }
  if (options.from) {
    where.push("gl.entry_date >= ?");
    params.push(options.from);
  }
  if (options.to) {
    where.push("gl.entry_date <= ?");
    params.push(options.to);
  }
  if (options.asOf) {
    where.push("gl.entry_date <= ?");
    params.push(options.asOf);
  }

  const rows = await run(
    executor,
    `SELECT gl.id, gl.journal_entry_id, gl.account_id, gl.entry_date, gl.period, gl.description,
            gl.memo, gl.reference, gl.debit, gl.credit, gl.running_balance, gl.outlet_id,
            gl.party_type, gl.party_id, gl.source_type, gl.source_id,
            coa.code AS account_code, coa.name AS account_name, coa.root_type, coa.account_type
       FROM gl_entries gl
       LEFT JOIN chart_of_accounts coa ON coa.id = gl.account_id AND coa.tenant_id = gl.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY gl.entry_date ASC, gl.id ASC`,
    params
  );

  return rows.map((row) => ({
    ...row,
    debit_minor: money.toMinor(row.debit),
    credit_minor: money.toMinor(row.credit),
  }));
}

/**
 * The trial balance of a tenant.
 * @param {object} executor
 * @param {number} tenantId
 * @param {{asOf?:string}} [options]
 */
async function getTrialBalance(executor, tenantId, options = {}) {
  const rows = await selectLedgerRows(executor, tenantId, { asOf: options.asOf });
  const summary = summariseTrialBalance(rows);
  return {
    accounts: summary.accounts.map((account) => ({
      ...account,
      debit: toMajor(account.debit_minor),
      credit: toMajor(account.credit_minor),
      balance: toMajor(account.balance_minor),
    })),
    total_debit: toMajor(summary.totalDebitMinor),
    total_credit: toMajor(summary.totalCreditMinor),
    difference: toMajor(summary.differenceMinor),
    balanced: summary.balanced,
    total_debit_minor: summary.totalDebitMinor,
    total_credit_minor: summary.totalCreditMinor,
    difference_minor: summary.differenceMinor,
  };
}

/**
 * The income and the expense of a period, grouped by account.
 * @param {object} executor
 * @param {number} tenantId
 * @param {{from:string, to:string}} range
 */
async function selectPeriodGroups(executor, tenantId, range) {
  const rows = await selectLedgerRows(executor, tenantId, { from: range.from, to: range.to });

  const income = new Map();
  const expense = new Map();

  for (const row of rows) {
    const amountMinor = row.debit_minor - row.credit_minor;
    const target = row.root_type === "Income" ? income : row.root_type === "Expense" ? expense : null;
    if (!target) continue;

    const key = String(row.account_id);
    const bucket = target.get(key) || {
      account_id: row.account_id,
      code: row.account_code,
      name: row.account_name,
      account_type: row.account_type,
      amount_minor: 0,
    };
    /* income is a credit, expenses are a debit — normalise to a positive figure */
    bucket.amount_minor += row.root_type === "Income" ? -amountMinor : amountMinor;
    target.set(key, bucket);
  }

  return {
    income: [...income.values()],
    expense: [...expense.values()],
  };
}

/**
 * The profit & loss of a period with the comparison period.
 * @param {object} executor
 * @param {number} tenantId
 * @param {{from:string, to:string, compareFrom?:string, compareTo?:string}} range
 */
async function getProfitAndLoss(executor, tenantId, range = {}) {
  const current = await selectPeriodGroups(executor, tenantId, range);
  let previous = { income: [], expense: [] };
  if (range.compareFrom && range.compareTo) {
    previous = await selectPeriodGroups(executor, tenantId, {
      from: range.compareFrom,
      to: range.compareTo,
    });
  }

  const totals = computeProfitAndLoss({
    income: current.income,
    expense: current.expense,
    previousIncome: previous.income,
    previousExpense: previous.expense,
  });

  return {
    income: current.income.map((row) => ({ ...row, amount: toMajor(row.amount_minor) })),
    expense: current.expense.map((row) => ({ ...row, amount: toMajor(row.amount_minor) })),
    previous_income: previous.income.map((row) => ({ ...row, amount: toMajor(row.amount_minor) })),
    previous_expense: previous.expense.map((row) => ({ ...row, amount: toMajor(row.amount_minor) })),
    totals: {
      income: toMajor(totals.income_minor),
      expense: toMajor(totals.expense_minor),
      net_profit: toMajor(totals.net_profit_minor),
      previous_income: toMajor(totals.previous_income_minor),
      previous_expense: toMajor(totals.previous_expense_minor),
      previous_net_profit: toMajor(totals.previous_net_profit_minor),
      income_minor: totals.income_minor,
      expense_minor: totals.expense_minor,
      net_profit_minor: totals.net_profit_minor,
      previous_net_profit_minor: totals.previous_net_profit_minor,
    },
  };
}

/**
 * The balance sheet at a date.
 * @param {object} executor
 * @param {number} tenantId
 * @param {{asOf?:string}} [options]
 */
async function getBalanceSheet(executor, tenantId, options = {}) {
  const asOf = options.asOf || null;
  const rows = await selectLedgerRows(executor, tenantId, { asOf });

  const groups = { Asset: [], Liability: [], Equity: [], Income: [], Expense: [] };
  const byAccount = new Map();

  for (const row of rows) {
    const key = String(row.account_id);
    const bucket = byAccount.get(key) || {
      account_id: row.account_id,
      code: row.account_code,
      name: row.account_name,
      root_type: row.root_type,
      account_type: row.account_type,
      amount_minor: 0,
    };
    bucket.amount_minor += row.debit_minor - row.credit_minor;
    byAccount.set(key, bucket);
  }

  for (const bucket of byAccount.values()) {
    const group = groups[bucket.root_type];
    if (!group) continue;
    /* liabilities, equity and income carry a credit balance — flip to a positive figure */
    group.push({
      ...bucket,
      amount_minor:
        bucket.root_type === "Liability" ||
        bucket.root_type === "Equity" ||
        bucket.root_type === "Income"
          ? -bucket.amount_minor
          : bucket.amount_minor,
    });
  }

  const sheet = computeBalanceSheet({
    assets: groups.Asset,
    liabilities: groups.Liability,
    equity: groups.Equity,
    income: groups.Income,
    expense: groups.Expense,
  });

  const format = (rows) =>
    rows.map((row) => ({ ...row, amount: toMajor(row.amount_minor) }));

  return {
    assets: format(groups.Asset),
    liabilities: format(groups.Liability),
    equity: format(groups.Equity),
    totals: {
      assets: toMajor(sheet.assets_minor),
      liabilities: toMajor(sheet.liabilities_minor),
      equity: toMajor(sheet.equity_minor),
      current_earnings: toMajor(sheet.current_earnings_minor),
      total_equity: toMajor(sheet.total_equity_minor),
      liabilities_and_equity: toMajor(sheet.liabilities_and_equity_minor),
      difference: toMajor(sheet.difference_minor),
      balanced: sheet.balanced,
    },
  };
}

/**
 * The cash flow statement (indirect method).
 * @param {object} executor
 * @param {number} tenantId
 * @param {{from:string, to:string}} range
 */
async function getCashFlow(executor, tenantId, range = {}) {
  const profit = await getProfitAndLoss(executor, tenantId, range);

  const cashFlowRows = await run(
    executor,
    `SELECT gl.account_id, gl.debit, gl.credit, coa.code AS account_code, coa.name AS account_name,
            coa.account_type, coa.root_type
       FROM gl_entries gl
       JOIN chart_of_accounts coa ON coa.id = gl.account_id AND coa.tenant_id = gl.tenant_id
      WHERE gl.tenant_id = ? AND gl.entry_date >= ? AND gl.entry_date <= ?
        AND coa.root_type IN ('Asset','Liability','Equity')
      ORDER BY gl.entry_date ASC, gl.id ASC`,
    [tenantId, range.from, range.to]
  );

  let depreciationMinor = 0;
  let investingMinor = 0;
  let financingMinor = 0;
  let operatingAdjustmentMinor = 0;

  for (const row of cashFlowRows) {
    const amountMinor = money.toMinor(row.debit) - money.toMinor(row.credit);
    const key = String(row.account_code || "");

    if (key === "5290" || row.account_name === "Depreciation Expense") {
      depreciationMinor += amountMinor;
      continue;
    }
    if (row.root_type === "Asset" && row.account_type === "fixed_asset") {
      investingMinor -= amountMinor;
      continue;
    }
    if (row.root_type === "Liability" || row.root_type === "Equity") {
      financingMinor -= amountMinor;
      continue;
    }
    operatingAdjustmentMinor += amountMinor;
  }

  const flow = computeCashFlow({
    netIncomeMinor: profit.totals.net_profit_minor,
    depreciationMinor,
    workingCapitalMinor: operatingAdjustmentMinor,
    investingMinor,
    financingMinor,
  });

  return {
    net_income: toMajor(flow.net_income_minor),
    depreciation: toMajor(flow.depreciation_minor),
    working_capital: toMajor(flow.working_capital_minor),
    operating: toMajor(flow.operating_minor),
    investing: toMajor(flow.investing_minor),
    financing: toMajor(flow.financing_minor),
    net_change: toMajor(flow.net_change_minor),
    operating_minor: flow.operating_minor,
    investing_minor: flow.investing_minor,
    financing_minor: flow.financing_minor,
    net_change_minor: flow.net_change_minor,
  };
}

/**
 * The day book: every posting of a period, grouped by day.
 * @param {object} executor
 * @param {number} tenantId
 * @param {{from:string, to:string}} range
 */
async function getDayBook(executor, tenantId, range = {}) {
  const rows = await selectLedgerRows(executor, tenantId, range);
  const days = new Map();

  for (const row of rows) {
    const key = String(row.entry_date);
    const bucket = days.get(key) || {
      date: row.entry_date,
      debit_minor: 0,
      credit_minor: 0,
      lines: [],
    };
    bucket.debit_minor += row.debit_minor;
    bucket.credit_minor += row.credit_minor;
    bucket.lines.push({
      entry_date: row.entry_date,
      journal_entry_id: row.journal_entry_id,
      account_code: row.account_code,
      account_name: row.account_name,
      description: row.description,
      debit: toMajor(row.debit_minor),
      credit: toMajor(row.credit_minor),
      reference: row.reference,
    });
    days.set(key, bucket);
  }

  const list = [...days.values()].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return list.map((day) => ({
    date: day.date,
    debit: toMajor(day.debit_minor),
    credit: toMajor(day.credit_minor),
    difference: toMajor(day.debit_minor - day.credit_minor),
    lines: day.lines,
  }));
}

/**
 * The general ledger of one account, with the running balance.
 * @param {object} executor
 * @param {number} tenantId
 * @param {{accountId:number, from?:string, to?:string, openingBalanceMinor?:number}} options
 */
async function getGeneralLedger(executor, tenantId, options = {}) {
  if (!options.accountId) {
    throw AppError.badRequest("VALIDATION_ERROR", "An account id is required");
  }

  const rows = await selectLedgerRows(executor, tenantId, {
    accountId: options.accountId,
    from: options.from,
    to: options.to,
  });

  const withBalance = computeRunningBalance(rows, options.openingBalanceMinor || 0);
  const account = await run(
    executor,
    "SELECT id, code, name, root_type, account_type FROM chart_of_accounts WHERE id = ? AND tenant_id = ?",
    [options.accountId, tenantId]
  );

  return {
    account: account[0] || null,
    rows: withBalance.map((row) => ({
      ...row,
      debit: toMajor(row.debit_minor),
      credit: toMajor(row.credit_minor),
      running_balance: toMajor(row.running_balance_minor),
    })),
    opening_balance: toMajor(options.openingBalanceMinor || 0),
    closing_balance: toMajor(
      withBalance.length ? withBalance[withBalance.length - 1].running_balance_minor : 0
    ),
  };
}

/**
 * The outstanding receivables of the tenant, aged.
 * @param {object} executor
 * @param {number} tenantId
 * @param {{asOf?:string, creditDays?:number}} [options]
 */
async function getAgedReceivables(executor, tenantId, options = {}) {
  const creditDays = Number(options.creditDays) || 30;
  const asOf = options.asOf || null;

  const invoices = await run(
    executor,
    `SELECT i.id, i.bill_number, i.customer_name, i.customer_id, i.total, i.paid_amount, i.created_at,
            COALESCE(i.status, 'open') AS status
       FROM invoices i
      WHERE i.tenant_id = ?
        AND i.status NOT IN ('paid','cancelled','refunded')
        AND i.total > COALESCE(i.paid_amount, 0)
      ORDER BY i.created_at ASC`,
    [tenantId]
  );

  const outstanding = invoices.map((invoice) => {
    const totalMinor = money.toMinor(invoice.total);
    const paidMinor = money.toMinor(invoice.paid_amount);
    const created = new Date(invoice.created_at);
    const due = new Date(created.getTime());
    due.setDate(due.getDate() + creditDays);
    return {
      reference_id: invoice.id,
      reference_no: invoice.bill_number || `INV-${invoice.id}`,
      party_name: invoice.customer_name || "Walk-in customer",
      party_id: invoice.customer_id || null,
      invoice_date: invoice.created_at,
      due_date: due.toISOString().slice(0, 10),
      total: toMajor(totalMinor),
      paid: toMajor(paidMinor),
      amount_minor: totalMinor - paidMinor,
      outstanding: toMajor(totalMinor - paidMinor),
    };
  });

  const ageing = summariseAgeing(outstanding, asOf || new Date());
  return {
    rows: ageing.rows.map((row) => ({ ...row, amount: toMajor(row.amount_minor) })),
    buckets: Object.fromEntries(
      Object.entries(ageing.buckets).map(([bucket, value]) => [bucket, toMajor(value)])
    ),
    total: toMajor(ageing.total_minor),
    total_minor: ageing.total_minor,
  };
}

/**
 * The outstanding payables of the tenant, aged.
 * @param {object} executor
 * @param {number} tenantId
 * @param {{asOf?:string, creditDays?:number}} [options]
 */
async function getAgedPayables(executor, tenantId, options = {}) {
  const creditDays = Number(options.creditDays) || 30;
  const asOf = options.asOf || null;

  const receipts = await run(
    executor,
    `SELECT pr.id, pr.grn_number, pr.invoice_number, pr.invoice_date, pr.total_amount,
            pr.supplier_id, s.name AS supplier_name
       FROM purchase_receipts pr
       LEFT JOIN suppliers s ON s.id = pr.supplier_id AND s.tenant_id = pr.tenant_id
      WHERE pr.tenant_id = ? AND pr.status = 'received' AND pr.total_amount > 0
      ORDER BY pr.invoice_date ASC`,
    [tenantId]
  );

  const allocations = await run(
    executor,
    `SELECT pa.reference_type, pa.reference_id, SUM(pa.amount) AS allocated
       FROM payment_allocations pa
      WHERE pa.tenant_id = ? AND pa.reference_type = 'purchase_receipt'
      GROUP BY pa.reference_type, pa.reference_id`,
    [tenantId]
  );

  const allocatedBy = new Map();
  for (const row of allocations) {
    allocatedBy.set(String(row.reference_id), money.toMinor(row.allocated));
  }

  const outstanding = receipts.map((receipt) => {
    const totalMinor = money.toMinor(receipt.total_amount);
    const paidMinor = allocatedBy.get(String(receipt.id)) || 0;
    const base = receipt.invoice_date ? new Date(receipt.invoice_date) : new Date(receipt.id);
    const due = new Date(base.getTime());
    due.setDate(due.getDate() + creditDays);
    return {
      reference_id: receipt.id,
      reference_no: receipt.invoice_number || receipt.grn_number || `GRN-${receipt.id}`,
      party_name: receipt.supplier_name || "Supplier",
      party_id: receipt.supplier_id || null,
      invoice_date: receipt.invoice_date,
      due_date: due.toISOString().slice(0, 10),
      total: toMajor(totalMinor),
      paid: toMajor(paidMinor),
      amount_minor: totalMinor - paidMinor,
      outstanding: toMajor(totalMinor - paidMinor),
    };
  });

  const ageing = summariseAgeing(outstanding, asOf || new Date());
  return {
    rows: ageing.rows.map((row) => ({ ...row, amount: toMajor(row.amount_minor) })),
    buckets: Object.fromEntries(
      Object.entries(ageing.buckets).map(([bucket, value]) => [bucket, toMajor(value)])
    ),
    total: toMajor(ageing.total_minor),
    total_minor: ageing.total_minor,
  };
}

/**
 * The expenses of a period.
 * @param {object} executor
 * @param {number} tenantId
 * @param {{from?:string, to?:string, outletId?:number}} [options]
 */
async function getExpenseReport(executor, tenantId, options = {}) {
  const where = ["e.tenant_id = ?"];
  const params = [tenantId];

  if (options.from) {
    where.push("e.expense_date >= ?");
    params.push(options.from);
  }
  if (options.to) {
    where.push("e.expense_date <= ?");
    params.push(options.to);
  }
  if (options.outletId) {
    where.push("e.outlet_id = ?");
    params.push(options.outletId);
  }

  const expenses = await run(
    executor,
    `SELECT e.id, e.category, e.description, e.amount, e.expense_date, e.outlet_id, e.scope,
            e.is_recurring, e.payment_method, e.vendor, e.status, coa.name AS account_name
       FROM expenses e
       LEFT JOIN chart_of_accounts coa ON coa.id = e.account_id AND coa.tenant_id = e.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY e.expense_date DESC, e.id DESC`,
    params
  );

  const rows = expenses.map((row) => ({
    ...row,
    amount_minor: money.toMinor(row.amount),
  }));

  const summary = summariseExpenses(rows);

  return {
    rows: rows.map((row) => ({ ...row, amount: toMajor(row.amount_minor) })),
    total: toMajor(summary.total_minor),
    total_minor: summary.total_minor,
    count: summary.count,
    by_category: summary.by_category.map((row) => ({
      category: row.category,
      amount: toMajor(row.amount_minor),
      amount_minor: row.amount_minor,
    })),
  };
}

/**
 * Reconcile the revenue of the general ledger with the invoice totals of the
 * same period.
 *
 * The ledger is the book of record, the invoices are the operational source.
 * When every sale was posted, the two must be identical.
 *
 * @param {object} executor
 * @param {number} tenantId
 * @param {{from:string, to:string}} range
 */
async function getRevenueReconciliation(executor, tenantId, range = {}) {
  const ledgerRows = await run(
    executor,
    `SELECT coa.code AS account_code, coa.name AS account_name,
            SUM(gl.debit) AS debit, SUM(gl.credit) AS credit
       FROM gl_entries gl
       JOIN chart_of_accounts coa ON coa.id = gl.account_id AND coa.tenant_id = gl.tenant_id
      WHERE gl.tenant_id = ? AND gl.entry_date >= ? AND gl.entry_date <= ?
        AND coa.root_type = 'Income'
      GROUP BY coa.code, coa.name
      ORDER BY coa.code ASC`,
    [tenantId, range.from, range.to]
  );

  let ledgerMinor = 0;
  const accounts = ledgerRows.map((row) => {
    const debit = money.toMinor(row.debit);
    const credit = money.toMinor(row.credit);
    const net = credit - debit;
    ledgerMinor += net;
    return {
      account_code: row.account_code,
      account_name: row.account_name,
      debit: toMajor(debit),
      credit: toMajor(credit),
      revenue: toMajor(net),
      revenue_minor: net,
    };
  });

  const invoiceRows = await run(
    executor,
    `SELECT COUNT(*) AS invoice_count,
            COALESCE(SUM(total), 0) AS invoice_total,
            COALESCE(SUM(sub_total), 0) AS invoice_net_total,
            COALESCE(SUM(tax_total), 0) AS invoice_tax_total
       FROM invoices
      WHERE tenant_id = ? AND DATE(created_at) >= ? AND DATE(created_at) <= ?
        AND status NOT IN ('cancelled', 'refunded')`,
    [tenantId, range.from, range.to]
  );

  const invoice = invoiceRows[0] || {};
  const invoiceMinor = money.toMinor(invoice.invoice_total);
  const differenceMinor = ledgerMinor - invoiceMinor;

  return {
    accounts,
    ledger_revenue: toMajor(ledgerMinor),
    ledger_revenue_minor: ledgerMinor,
    invoice_total: toMajor(invoiceMinor),
    invoice_total_minor: invoiceMinor,
    invoice_count: Number(invoice.invoice_count || 0),
    invoice_net_total: toMajor(money.toMinor(invoice.invoice_net_total)),
    invoice_tax_total: toMajor(money.toMinor(invoice.invoice_tax_total)),
    difference: toMajor(differenceMinor),
    difference_minor: differenceMinor,
    reconciled: differenceMinor === 0,
  };
}

/* -------------------------------------------------------------------------- */
/* Exports                                                                      */
/* -------------------------------------------------------------------------- */

exports.AGEING_BUCKETS = AGEING_BUCKETS;
exports.normaliseRows = normaliseRows;
exports.run = run;
exports.ageingBucket = ageingBucket;
exports.daysBetween = daysBetween;
exports.computeRunningBalance = computeRunningBalance;
exports.summariseTrialBalance = summariseTrialBalance;
exports.computeProfitAndLoss = computeProfitAndLoss;
exports.computeBalanceSheet = computeBalanceSheet;
exports.computeCashFlow = computeCashFlow;
exports.summariseAgeing = summariseAgeing;
exports.summariseExpenses = summariseExpenses;
exports.toMajor = toMajor;
exports.selectLedgerRows = selectLedgerRows;
exports.getTrialBalance = getTrialBalance;
exports.getProfitAndLoss = getProfitAndLoss;
exports.getBalanceSheet = getBalanceSheet;
exports.getCashFlow = getCashFlow;
exports.getDayBook = getDayBook;
exports.getGeneralLedger = getGeneralLedger;
exports.getAgedReceivables = getAgedReceivables;
exports.getAgedPayables = getAgedPayables;
exports.getExpenseReport = getExpenseReport;
exports.getRevenueReconciliation = getRevenueReconciliation;
