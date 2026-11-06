/**
 * Accounting facade.
 *
 * One entry point for the whole accounting area: the chart of accounts, the
 * journals, the general ledger, payments, banking, budgets, periods, the
 * posting engine, expenses and the customer credit ledger.
 *
 * It also owns the tenant bootstrap: `ensureTenantAccounting` seeds the
 * default chart of accounts, the account mapping and the default posting
 * rules the first time an accountant opens the accounting area.
 */

const chart = require("./chart_of_accounts.service");
const journal = require("./journal.service");
const ledger = require("./general_ledger.service");
const paymentEntry = require("./payment_entry.service");
const bank = require("./bank_reconciliation.service");
const budget = require("./budget.service");
const fiscalPeriod = require("./fiscal_period.service");
const recurring = require("./recurring_journal.service");
const accountingAudit = require("./accounting_audit.service");
const postingEngine = require("./posting_engine.service");
const expense = require("./expense.service");
const customerCredit = require("./customer_credit.service");

/**
 * The posting rules a tenant starts with.
 *
 * They are ordinary rules: an accountant edits them, disables them or adds
 * their own. Every generated entry is a DRAFT.
 */
const DEFAULT_POSTING_RULES = [
  {
    event_name: "order.paid",
    name: "Order paid — cash to sales",
    debit_account_key: "cash_in_hand",
    credit_account_key: "food_sales",
    tax_account_key: "gst_output_payable",
    amount_basis: "total",
    tax_treatment: "none",
    tax_percent: 0,
  },
  {
    event_name: "payment.captured",
    name: "Payment captured — cash to card settlement",
    debit_account_key: "cash_in_hand",
    credit_account_key: "card_settlement_receivable",
    tax_account_key: null,
    amount_basis: "total",
    tax_treatment: "none",
    tax_percent: 0,
  },
  {
    event_name: "refund.completed",
    name: "Refund completed — contra income to cash",
    debit_account_key: "discount_given",
    credit_account_key: "cash_in_hand",
    tax_account_key: null,
    amount_basis: "total",
    tax_treatment: "none",
    tax_percent: 0,
  },
  {
    event_name: "purchase.receipt.created",
    name: "Goods received — inventory to supplier",
    debit_account_key: "inventory",
    credit_account_key: "accounts_payable",
    tax_account_key: "gst_input_receivable",
    amount_basis: "total",
    tax_treatment: "none",
    tax_percent: 0,
  },
  {
    event_name: "inventory.adjusted",
    name: "Inventory adjusted — stock to food cost",
    debit_account_key: "inventory",
    credit_account_key: "food_cost",
    tax_account_key: null,
    amount_basis: "total",
    tax_treatment: "none",
    tax_percent: 0,
  },
  {
    event_name: "payroll.posted",
    name: "Payroll posted — salaries to payable",
    debit_account_key: "salary_expense",
    credit_account_key: "payroll_payable",
    tax_account_key: null,
    amount_basis: "total",
    tax_treatment: "none",
    tax_percent: 0,
  },
  {
    event_name: "expense.recorded",
    name: "Expense recorded — expense to cash",
    debit_account_key: null,
    credit_account_key: "cash_in_hand",
    tax_account_key: null,
    amount_basis: "total",
    tax_treatment: "none",
    tax_percent: 0,
  },
];

/* -------------------------------------------------------------------------- */
/* Bootstrap                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Make sure the tenant has a chart of accounts, an account mapping and the
 * default posting rules.
 *
 * The function is idempotent: it only creates what is missing.
 *
 * @param {number} tenantId
 * @param {string} [username]
 */
exports.ensureTenantAccounting = async (tenantId, username = null) => {
  const seeded = await chart.seedDefaultChartOfAccounts(tenantId, username);

  /* the account mapping mirrors the system keys of the chart */
  const accounts = await chart.listAccountsDB(tenantId, { is_active: 1 });
  const mapped = await postingEngine.listAccountMappingsDB(tenantId);
  const mappedKeys = new Set(mapped.map((row) => String(row.logical_key)));

  let mappingsCreated = 0;
  for (const account of accounts) {
    if (!account.system_key) continue;
    if (mappedKeys.has(String(account.system_key))) continue;
    await postingEngine.saveAccountMappingDB(tenantId, {
      logical_key: account.system_key,
      account_id: account.id,
      description: account.name,
    });
    mappingsCreated += 1;
  }

  /* the default posting rules */
  const rules = await postingEngine.listPostingRulesDB(tenantId);
  const ruleKeys = new Set(rules.map((rule) => `${rule.event_name}:${rule.name}`));

  let rulesCreated = 0;
  for (const rule of DEFAULT_POSTING_RULES) {
    if (ruleKeys.has(`${rule.event_name}:${rule.name}`)) continue;
    await postingEngine.savePostingRuleDB(tenantId, { ...rule, is_active: 1 });
    rulesCreated += 1;
  }

  return {
    accounts_seeded: seeded.created,
    mappings_created: mappingsCreated,
    rules_created: rulesCreated,
  };
};

/* -------------------------------------------------------------------------- */
/* Dashboard                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * A snapshot of the accounting area.
 *
 * @param {number} tenantId
 * @param {{from?:string, to?:string}} [options]
 */
exports.getAccountingSnapshotDB = async (tenantId, options = {}) => {
  const { query } = require("../db/pool");
  const executor = { query: (sql, params) => query(sql, params) };

  const to = options.to || new Date().toISOString().slice(0, 10);
  const from = options.from || `${to.slice(0, 4)}-01-01`;

  const trialBalance = await ledger.getTrialBalance(executor, tenantId, { asOf: to });
  const profit = await ledger.getProfitAndLoss(executor, tenantId, { from, to });
  const receivables = await ledger.getAgedReceivables(executor, tenantId, { asOf: to });
  const payables = await ledger.getAgedPayables(executor, tenantId, { asOf: to });

  const drafts = await query(
    "SELECT COUNT(*) AS total FROM journal_entries WHERE tenant_id = ? AND status = 'draft'",
    [tenantId]
  );

  return {
    trial_balance: {
      total_debit: trialBalance.total_debit,
      total_credit: trialBalance.total_credit,
      difference: trialBalance.difference,
      balanced: trialBalance.balanced,
    },
    profit_and_loss: profit.totals,
    receivables: { total: receivables.total, buckets: receivables.buckets },
    payables: { total: payables.total, buckets: payables.buckets },
    draft_entries: Number(drafts[0]?.total || 0),
  };
};

/**
 * The default accounting report range (a month).
 * @param {string|Date} [value]
 */
exports.defaultReportRange = (value = new Date()) => {
  const date = value instanceof Date ? value : new Date(value);
  const from = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
  const to = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
};

/**
 * The comparison range of a report (the previous period of the same length).
 * @param {{from:string, to:string}} range
 */
exports.comparisonRange = (range = {}) => fiscalPeriod.previousPeriod(range);

/* -------------------------------------------------------------------------- */
/* Re-exports                                                                   */
/* -------------------------------------------------------------------------- */

exports.chart = chart;
exports.journal = journal;
exports.ledger = ledger;
exports.paymentEntry = paymentEntry;
exports.bank = bank;
exports.budget = budget;
exports.fiscalPeriod = fiscalPeriod;
exports.recurring = recurring;
exports.accountingAudit = accountingAudit;
exports.postingEngine = postingEngine;
exports.expense = expense;
exports.customerCredit = customerCredit;

exports.DEFAULT_POSTING_RULES = DEFAULT_POSTING_RULES;
exports.ACCOUNTING_ROOT_TYPES = chart.ROOT_TYPES;
exports.ACCOUNTING_ACCOUNT_TYPES = chart.ACCOUNT_TYPES;
exports.JOURNAL_STATUSES = journal.JOURNAL_STATUSES;

/* Convenience re-exports of the pure helpers the API and the tests use. */
exports.computeEntryTotals = journal.computeEntryTotals;
exports.assertBalanced = journal.assertBalanced;
exports.summariseTrialBalance = ledger.summariseTrialBalance;
exports.buildDraftJournalForEvent = postingEngine.buildDraftJournalForEvent;
exports.buildEventKey = postingEngine.buildEventKey;
