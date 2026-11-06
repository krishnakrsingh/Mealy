/**
 * Accounting controller — chart of accounts, journals, ledger, payments,
 * banking, budgets, periods, recurring journals, the posting engine, the
 * customer credit ledger and the accounting audit.
 */

const { AppError } = require("../utils/errors");
const money = require("../utils/money");

const accounting = require("../services/accounting.service");
const chart = require("../services/chart_of_accounts.service");
const journal = require("../services/journal.service");
const ledger = require("../services/general_ledger.service");
const paymentEntry = require("../services/payment_entry.service");
const bank = require("../services/bank_reconciliation.service");
const budget = require("../services/budget.service");
const fiscalPeriod = require("../services/fiscal_period.service");
const recurring = require("../services/recurring_journal.service");
const accountingAudit = require("../services/accounting_audit.service");
const postingEngine = require("../services/posting_engine.service");
const customerCredit = require("../services/customer_credit.service");

/* -------------------------------------------------------------------------- */
/* Helpers                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Run a handler and translate a failure into an AppError.
 * @param {Function} fn
 */
function handle(fn) {
  return async (req, res) => {
    try {
      const result = await fn(req, res);
      if (result !== undefined && !res.headersSent) {
        return res.status(200).json({ success: true, data: result });
      }
      return result;
    } catch (error) {
      if (error && error.status) throw error;
      console.error(error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  };
}

/**
 * A pooled query executor the ledger service understands.
 */
function executor() {
  const { query } = require("../db/pool");
  return { query: (sql, params) => query(sql, params) };
}

/**
 * The report range of a request: explicit from/to, a type, or this month.
 * @param {object} req
 */
function reportRange(req) {
  const type = String(req.query.type || "custom");
  if (type === "custom" && req.query.from && req.query.to) {
    return { from: String(req.query.from).slice(0, 10), to: String(req.query.to).slice(0, 10) };
  }
  if (type === "today") {
    const today = new Date().toISOString().slice(0, 10);
    return { from: today, to: today };
  }
  if (type === "last_month") {
    const now = new Date();
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
    return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
  }
  return accounting.defaultReportRange();
}

/**
 * The range of a request plus the comparison range.
 * @param {object} req
 */
function rangeWithComparison(req) {
  const range = reportRange(req);
  const compare = accounting.comparisonRange(range);
  return {
    from: range.from,
    to: range.to,
    compareFrom: compare.from,
    compareTo: compare.to,
  };
}

/* -------------------------------------------------------------------------- */
/* Chart of accounts                                                            */
/* -------------------------------------------------------------------------- */

exports.getAccounts = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return chart.listAccountsDB(tenantId, {
    root_type: req.query.root_type,
    account_type: req.query.account_type,
    is_active: req.query.is_active,
    search: req.query.search,
  });
});

exports.getAccountTree = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return chart.getAccountTreeDB(tenantId);
});

exports.getAccount = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return chart.getAccountDB(tenantId, req.params.id);
});

exports.createAccount = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const account = await chart.createAccountDB(tenantId, req.body, req.user.username);
  res.status(201).json({ success: true, data: account });
});

exports.updateAccount = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return chart.updateAccountDB(tenantId, req.params.id, req.body, req.user.username);
});

exports.deleteAccount = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return chart.deleteAccountDB(tenantId, req.params.id, req.user.username);
});

exports.seedAccounts = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await accounting.ensureTenantAccounting(tenantId, req.user.username);
  res.status(201).json({ success: true, data: result });
});

/* -------------------------------------------------------------------------- */
/* Journal entries                                                              */
/* -------------------------------------------------------------------------- */

exports.getJournalEntries = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return journal.listJournalEntriesDB(tenantId, {
    status: req.query.status,
    period: req.query.period,
    from: req.query.from,
    to: req.query.to,
    account_id: req.query.account_id,
    limit: req.query.limit,
  });
});

exports.getJournalEntry = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  const entry = await journal.getJournalEntryDB(tenantId, req.params.id);
  return {
    ...entry,
    total_debit_minor: money.toMinor(entry.total_debit),
    total_credit_minor: money.toMinor(entry.total_credit),
    total_debit_formatted: money.format(money.toMinor(entry.total_debit)),
    total_credit_formatted: money.format(money.toMinor(entry.total_credit)),
  };
});

exports.createJournalEntry = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const entry = await journal.createJournalEntryDB(tenantId, req.body, req.user.username);
  res.status(201).json({ success: true, data: entry });
});

exports.updateJournalEntry = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return journal.updateJournalEntryDB(tenantId, req.params.id, req.body, req.user.username);
});

exports.submitJournalEntry = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return journal.submitJournalEntryDB(tenantId, req.params.id, req.user.username);
});

exports.postJournalEntry = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return journal.postJournalEntryDB(tenantId, req.params.id, req.user.username);
});

exports.cancelJournalEntry = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return journal.cancelJournalEntryDB(tenantId, req.params.id, req.body || {}, req.user.username);
});

exports.reverseJournalEntry = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  const reversal = await journal.reverseJournalEntryDB(
    tenantId,
    req.params.id,
    req.body || {},
    req.user.username
  );
  return reversal;
});

/* -------------------------------------------------------------------------- */
/* Reports                                                                      */
/* -------------------------------------------------------------------------- */

exports.getTrialBalance = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  const range = reportRange(req);
  return ledger.getTrialBalance(executor(), tenantId, { asOf: range.to });
});

exports.getProfitLoss = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  const range = rangeWithComparison(req);
  const profit = await ledger.getProfitAndLoss(executor(), tenantId, range);
  const reconciliation = await ledger.getRevenueReconciliation(executor(), tenantId, range);
  return { ...profit, reconciliation };
});

exports.getBalanceSheet = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  const range = reportRange(req);
  return ledger.getBalanceSheet(executor(), tenantId, { asOf: range.to });
});

exports.getCashFlow = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  const range = reportRange(req);
  return ledger.getCashFlow(executor(), tenantId, range);
});

exports.getDayBook = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  const range = reportRange(req);
  return ledger.getDayBook(executor(), tenantId, range);
});

exports.getGeneralLedger = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  const range = reportRange(req);
  return ledger.getGeneralLedger(executor(), tenantId, {
    accountId: Number(req.query.account_id),
    from: range.from,
    to: range.to,
  });
});

exports.getAgedReceivables = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  const range = reportRange(req);
  return ledger.getAgedReceivables(executor(), tenantId, { asOf: range.to });
});

exports.getAgedPayables = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  const range = reportRange(req);
  return ledger.getAgedPayables(executor(), tenantId, { asOf: range.to });
});

exports.getExpenseReport = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  const range = reportRange(req);
  return ledger.getExpenseReport(executor(), tenantId, {
    from: range.from,
    to: range.to,
    outletId: req.query.outlet_id ? Number(req.query.outlet_id) : undefined,
  });
});

exports.getBudgetVsActual = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  const range = reportRange(req);
  return budget.getBudgetVsActual(executor(), tenantId, range);
});

exports.getCashSettlementAudit = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  const range = reportRange(req);
  return accountingAudit.getCashSettlementAudit(executor(), tenantId, range);
});

/* -------------------------------------------------------------------------- */
/* Audit                                                                        */
/* -------------------------------------------------------------------------- */

exports.runAudit = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return accountingAudit.runAccountingAuditDB(tenantId, {
    persist: req.query.persist !== "false",
  });
});

exports.getAuditFindings = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return accountingAudit.listAuditFindingsDB(tenantId, {
    status: req.query.status,
    limit: req.query.limit,
  });
});

/* -------------------------------------------------------------------------- */
/* Payment entries                                                              */
/* -------------------------------------------------------------------------- */

exports.getPaymentEntries = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return paymentEntry.listPaymentEntriesDB(tenantId, {
    entry_type: req.query.entry_type,
    party_id: req.query.party_id,
    from: req.query.from,
    to: req.query.to,
    limit: req.query.limit,
  });
});

exports.getUnallocatedPayments = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return paymentEntry.listUnallocatedPaymentsDB(tenantId);
});

exports.getPaymentEntry = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return paymentEntry.getPaymentEntryDB(tenantId, req.params.id);
});

exports.createPaymentEntry = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const entry = await paymentEntry.createPaymentEntryDB(tenantId, req.body, req.user.username);
  res.status(201).json({ success: true, data: entry });
});

exports.allocatePayment = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  const allocations = Array.isArray(req.body.allocations)
    ? req.body.allocations
    : [req.body];
  return paymentEntry.allocatePaymentDB(tenantId, req.params.id, allocations, req.user.username);
});

exports.removeAllocation = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return paymentEntry.removeAllocationDB(
    tenantId,
    req.params.id,
    req.params.allocationId,
    req.user.username
  );
});

/* -------------------------------------------------------------------------- */
/* Bank                                                                         */
/* -------------------------------------------------------------------------- */

exports.getBankAccounts = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return bank.listBankAccountsDB(tenantId);
});

exports.createBankAccount = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const account = await bank.createBankAccountDB(tenantId, req.body, req.user.username);
  res.status(201).json({ success: true, data: account });
});

exports.getBankTransactions = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return bank.listBankTransactionsDB(tenantId, req.params.id, {
    status: req.query.status,
    from: req.query.from,
    to: req.query.to,
  });
});

exports.importStatement = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const csv = typeof req.body.csv === "string" ? req.body.csv : "";
  if (!csv.trim()) {
    throw AppError.badRequest("VALIDATION_ERROR", "The CSV statement is required");
  }
  const result = await bank.importStatementDB(
    tenantId,
    req.params.id,
    csv,
    { mapping: req.body.mapping, fileName: req.body.file_name },
    req.user.username
  );
  res.status(201).json({ success: true, data: result });
});

exports.getReconciliationSuggestions = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return bank.suggestReconciliationDB(tenantId, req.params.id);
});

exports.reconcileTransaction = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return bank.reconcileTransactionDB(tenantId, req.params.id, req.body || {}, req.user.username);
});

exports.unreconcileTransaction = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return bank.unreconcileTransactionDB(tenantId, req.params.id, req.user.username);
});

exports.getUnmatchedTransactions = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return bank.getUnmatchedReportDB(tenantId, {
    bankAccountId: req.query.bank_account_id ? Number(req.query.bank_account_id) : undefined,
  });
});

/* -------------------------------------------------------------------------- */
/* Budgets                                                                      */
/* -------------------------------------------------------------------------- */

exports.getBudgets = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return budget.listBudgetsDB(tenantId, {
    status: req.query.status,
    from: req.query.from,
    to: req.query.to,
  });
});

exports.getBudget = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return budget.getBudgetDB(tenantId, req.params.id);
});

exports.createBudget = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const created = await budget.createBudgetDB(tenantId, req.body, req.user.username);
  res.status(201).json({ success: true, data: created });
});

exports.deleteBudget = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return budget.deleteBudgetDB(tenantId, req.params.id, req.user.username);
});

exports.checkBudget = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  const accountId = Number(req.body.account_id);
  const amount = Number(req.body.amount_minor !== undefined ? req.body.amount_minor : req.body.amount);
  return budget.checkBudget(accountId, amount, tenantId, {
    date: req.body.date,
  });
});

/* -------------------------------------------------------------------------- */
/* Fiscal years and periods                                                     */
/* -------------------------------------------------------------------------- */

exports.getFiscalYears = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return fiscalPeriod.listFiscalYearsDB(tenantId);
});

exports.createFiscalYear = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const created = await fiscalPeriod.createFiscalYearDB(tenantId, req.body, req.user.username);
  res.status(201).json({ success: true, data: created });
});

exports.closeFiscalYear = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return fiscalPeriod.closeFiscalYearDB(tenantId, req.params.id, req.user.username);
});

exports.getPeriods = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return fiscalPeriod.listPeriodsDB(tenantId, {
    status: req.query.status,
    fiscal_year_id: req.query.fiscal_year_id,
  });
});

exports.createPeriod = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const created = await fiscalPeriod.createPeriodDB(tenantId, req.body, req.user.username);
  res.status(201).json({ success: true, data: created });
});

exports.lockPeriod = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return fiscalPeriod.setPeriodStatusDB(tenantId, req.params.id, "locked", req.user.username);
});

exports.unlockPeriod = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return fiscalPeriod.setPeriodStatusDB(tenantId, req.params.id, "open", req.user.username);
});

exports.closePeriod = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return fiscalPeriod.closePeriodDB(tenantId, req.params.id, { username: req.user.username });
});

exports.submitPeriodClose = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return fiscalPeriod.submitPeriodCloseDB(tenantId, req.params.id, {
    username: req.user.username,
    post: req.body && req.body.post === true,
  });
});

exports.getOpeningBalances = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return fiscalPeriod.listOpeningBalancesDB(tenantId, req.query.fiscal_year_id);
});

exports.saveOpeningBalance = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const saved = await fiscalPeriod.saveOpeningBalanceDB(tenantId, req.body, req.user.username);
  res.status(201).json({ success: true, data: saved });
});

/* -------------------------------------------------------------------------- */
/* Recurring journals                                                           */
/* -------------------------------------------------------------------------- */

exports.getRecurringTemplates = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return recurring.listTemplatesDB(tenantId, { is_active: req.query.is_active });
});

exports.getRecurringTemplate = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return recurring.getTemplateDB(tenantId, req.params.id);
});

exports.createRecurringTemplate = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const created = await recurring.createTemplateDB(tenantId, req.body, req.user.username);
  res.status(201).json({ success: true, data: created });
});

exports.updateRecurringTemplate = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return recurring.updateTemplateDB(tenantId, req.params.id, req.body, req.user.username);
});

exports.deleteRecurringTemplate = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return recurring.deleteTemplateDB(tenantId, req.params.id, req.user.username);
});

exports.generateRecurringTemplates = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const generated = await recurring.generateDueTemplatesDB(tenantId, {
    asOf: req.body ? req.body.as_of : undefined,
  });
  res.status(201).json({ success: true, data: { generated: generated.length, entries: generated } });
});

/* -------------------------------------------------------------------------- */
/* Posting engine                                                               */
/* -------------------------------------------------------------------------- */

exports.getPostingRules = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return postingEngine.listPostingRulesDB(tenantId, {
    event_name: req.query.event_name,
    is_active: req.query.is_active,
  });
});

exports.savePostingRule = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const rule = await postingEngine.savePostingRuleDB(tenantId, req.body);
  res.status(201).json({ success: true, data: rule });
});

exports.deletePostingRule = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return postingEngine.deletePostingRuleDB(tenantId, req.params.id);
});

exports.getAccountMapping = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return postingEngine.listAccountMappingsDB(tenantId);
});

exports.saveAccountMapping = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const mapping = await postingEngine.saveAccountMappingDB(tenantId, req.body);
  res.status(201).json({ success: true, data: mapping });
});

exports.deleteAccountMapping = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return postingEngine.deleteAccountMappingDB(tenantId, req.params.id);
});

/* -------------------------------------------------------------------------- */
/* Customer credit                                                               */
/* -------------------------------------------------------------------------- */

exports.getCustomerCredit = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return customerCredit.getCustomerCreditDB(tenantId, req.params.phone);
});

exports.checkCustomerCredit = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  const amount = Number(req.query.amount_minor !== undefined ? req.query.amount_minor : req.query.amount);
  return customerCredit.checkCustomerCredit(req.params.phone, amount, tenantId);
});

exports.createCreditTransaction = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const created = await customerCredit.createCreditTransactionDB(
    tenantId,
    req.body,
    req.user.username
  );
  res.status(201).json({ success: true, data: created });
});

exports.setCreditLimit = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  const amount = Number(req.body.amount_minor !== undefined ? req.body.amount_minor : req.body.amount);
  return customerCredit.setCreditLimitDB(tenantId, req.params.phone, amount, req.user.username);
});

/* -------------------------------------------------------------------------- */
/* Snapshot                                                                     */
/* -------------------------------------------------------------------------- */

exports.getSnapshot = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  const range = reportRange(req);
  return accounting.getAccountingSnapshotDB(tenantId, range);
});

/* -------------------------------------------------------------------------- */
/* Boot                                                                         */
/* -------------------------------------------------------------------------- */

/* The engine subscribes to the domain events and the scheduler generates the
 * recurring journals. Both are wired when the accounting router is loaded. */
postingEngine.registerPostingEngine();

require("../jobs/scheduler").register("recurring-journals", {
  everyMs: 60 * 60 * 1000,
  handler: async () => {
    const { query } = require("../db/pool");
    const tenants = await query("SELECT id FROM tenants WHERE is_active = 1");
    let generated = 0;
    for (const tenant of tenants) {
      const entries = await recurring.generateDueTemplatesDB(tenant.id);
      generated += entries.length;
    }
    return { generated };
  },
});
