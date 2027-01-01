const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const {
  validate,
  body,
  param,
  query,
  requiredString,
  optionalString,
  idParam,
} = require("../utils/validation");
const controller = require("../controllers/accounting.controller");

const router = Router();

/* Accounting is restricted to Accountants (INVOICES) and Admins/Owners (SETTINGS) */
const auth = [
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE]),
];
const writeAuth = [
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.ACCOUNTING_MANAGE]),
];
const journalWriteAuth = [
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.ACCOUNTING_MANAGE, PERMISSIONS.ACCOUNTING_JOURNALS_MANAGE]),
];

const dateQuery = [
  query("from").optional({ values: "falsy" }).isISO8601(),
  query("to").optional({ values: "falsy" }).isISO8601(),
];

/* -------------------------------------------------------------------------- */
/* Chart of accounts                                                            */
/* -------------------------------------------------------------------------- */

router.get("/accounts", ...auth, controller.getAccounts);

router.get("/accounts/tree", ...auth, controller.getAccountTree);

router.post(
  "/accounts/seed",
  ...writeAuth,
  validate([body("force").optional().isBoolean()]),
  controller.seedAccounts
);

router.post(
  "/accounts",
  ...writeAuth,
  validate([
    requiredString("code", { max: 32 }),
    requiredString("name", { max: 150 }),
    requiredString("account_type", { max: 40 }),
    body("root_type").optional().isIn(["Asset", "Liability", "Equity", "Income", "Expense"]),
    body("parent_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("is_group").optional().isBoolean(),
    body("is_postable").optional().isBoolean(),
    body("currency").optional().isLength({ max: 10 }),
    body("opening_balance").optional().isFloat(),
    optionalString("description", { max: 500 }),
    optionalString("system_key", { max: 64 }),
    body("is_active").optional().isBoolean(),
  ]),
  controller.createAccount
);

router.get("/accounts/:id", ...auth, validate([idParam("id")]), controller.getAccount);

router.patch(
  "/accounts/:id",
  ...writeAuth,
  validate([
    idParam("id"),
    optionalString("name", { max: 150 }),
    optionalString("description", { max: 500 }),
    body("is_active").optional().isBoolean(),
    body("is_postable").optional().isBoolean(),
    body("currency").optional().isLength({ max: 10 }),
    body("opening_balance").optional().isFloat(),
  ]),
  controller.updateAccount
);

router.delete(
  "/accounts/:id",
  ...writeAuth,
  validate([idParam("id")]),
  controller.deleteAccount
);

/* -------------------------------------------------------------------------- */
/* Journal entries                                                              */
/* -------------------------------------------------------------------------- */

router.get(
  "/journal-entries",
  ...auth,
  validate([
    query("status").optional({ values: "falsy" }).isIn(["draft", "submitted", "posted", "cancelled"]),
    query("period").optional({ values: "falsy" }).isLength({ max: 16 }),
    ...dateQuery,
    query("account_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("limit").optional({ values: "falsy" }).isInt({ min: 1, max: 500 }),
  ]),
  controller.getJournalEntries
);

router.post(
  "/journal-entries",
  ...journalWriteAuth,
  validate([
    body("entry_date").optional().isISO8601(),
    optionalString("memo", { max: 500 }),
    optionalString("reference", { max: 191 }),
    optionalString("source_type", { max: 64 }),
    optionalString("source_id", { max: 191 }),
    optionalString("attachment", { max: 500 }),
    body("lines").isArray({ min: 2, max: 100 }),
    body("lines.*.account_id").isInt({ min: 1 }),
    body("lines.*.debit_minor").optional().isInt({ min: 0 }),
    body("lines.*.credit_minor").optional().isInt({ min: 0 }),
    body("lines.*.debit").optional().isFloat({ min: 0 }),
    body("lines.*.credit").optional().isFloat({ min: 0 }),
    body("lines.*.description").optional().isLength({ max: 500 }),
    body("lines.*.tax_code").optional().isLength({ max: 32 }),
    body("lines.*.outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("lines.*.party_type").optional().isLength({ max: 32 }),
    body("lines.*.party_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.createJournalEntry
);

router.get("/journal-entries/:id", ...auth, validate([idParam("id")]), controller.getJournalEntry);

router.patch(
  "/journal-entries/:id",
  ...auth,
  validate([
    idParam("id"),
    body("entry_date").optional().isISO8601(),
    optionalString("memo", { max: 500 }),
    optionalString("reference", { max: 191 }),
    body("lines").optional().isArray({ min: 2, max: 100 }),
    body("lines.*.account_id").optional().isInt({ min: 1 }),
    body("lines.*.debit_minor").optional().isInt({ min: 0 }),
    body("lines.*.credit_minor").optional().isInt({ min: 0 }),
    body("lines.*.debit").optional().isFloat({ min: 0 }),
    body("lines.*.credit").optional().isFloat({ min: 0 }),
  ]),
  controller.updateJournalEntry
);

router.post(
  "/journal-entries/:id/submit",
  ...auth,
  validate([idParam("id")]),
  controller.submitJournalEntry
);

router.post(
  "/journal-entries/:id/post",
  ...auth,
  validate([idParam("id")]),
  controller.postJournalEntry
);

router.post(
  "/journal-entries/:id/cancel",
  ...auth,
  validate([idParam("id"), optionalString("reason", { max: 500 })]),
  controller.cancelJournalEntry
);

router.post(
  "/journal-entries/:id/reverse",
  ...auth,
  validate([idParam("id"), body("entry_date").optional().isISO8601(), optionalString("memo", { max: 500 })]),
  controller.reverseJournalEntry
);

/* -------------------------------------------------------------------------- */
/* Reports                                                                      */
/* -------------------------------------------------------------------------- */

router.get("/reports/trial-balance", ...auth, validate(dateQuery), controller.getTrialBalance);
router.get("/reports/profit-loss", ...auth, validate(dateQuery), controller.getProfitLoss);
router.get(
  "/reports/balance-sheet",
  ...auth,
  validate(dateQuery),
  controller.getBalanceSheet
);
router.get("/reports/cash-flow", ...auth, validate(dateQuery), controller.getCashFlow);
router.get("/reports/day-book", ...auth, validate(dateQuery), controller.getDayBook);
router.get(
  "/reports/general-ledger",
  ...auth,
  validate([...dateQuery, query("account_id").isInt({ min: 1 })]),
  controller.getGeneralLedger
);
router.get("/reports/aged-receivables", ...auth, validate(dateQuery), controller.getAgedReceivables);
router.get("/reports/aged-payables", ...auth, validate(dateQuery), controller.getAgedPayables);
router.get(
  "/reports/expenses",
  ...auth,
  validate([...dateQuery, query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 })]),
  controller.getExpenseReport
);
router.get("/reports/budget-vs-actual", ...auth, validate(dateQuery), controller.getBudgetVsActual);
router.get(
  "/reports/cash-settlement-audit",
  ...auth,
  validate(dateQuery),
  controller.getCashSettlementAudit
);

/* -------------------------------------------------------------------------- */
/* Audit                                                                        */
/* -------------------------------------------------------------------------- */

router.get(
  "/audit",
  ...auth,
  validate([query("persist").optional({ values: "falsy" }).isIn(["true", "false"])]),
  controller.runAudit
);

router.get(
  "/audit/findings",
  ...auth,
  validate([
    query("status").optional({ values: "falsy" }).isIn(["open", "resolved"]),
    query("limit").optional({ values: "falsy" }).isInt({ min: 1, max: 500 }),
  ]),
  controller.getAuditFindings
);

/* -------------------------------------------------------------------------- */
/* Payment entries                                                              */
/* -------------------------------------------------------------------------- */

router.get(
  "/payment-entries",
  ...auth,
  validate([
    query("entry_type").optional({ values: "falsy" }).isIn(["receive", "pay", "transfer"]),
    query("party_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    ...dateQuery,
    query("limit").optional({ values: "falsy" }).isInt({ min: 1, max: 500 }),
  ]),
  controller.getPaymentEntries
);

router.get("/payment-entries/unallocated", ...auth, controller.getUnallocatedPayments);

router.post(
  "/payment-entries",
  ...auth,
  validate([
    body("entry_date").optional().isISO8601(),
    body("entry_type").isIn(["receive", "pay", "transfer"]),
    body("amount").optional().isFloat({ min: 0 }),
    body("amount_minor").optional().isInt({ min: 0 }),
    body("account_id").isInt({ min: 1 }),
    body("counter_account_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("party_type").optional().isLength({ max: 32 }),
    body("party_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    optionalString("party_name", { max: 191 }),
    optionalString("reference", { max: 191 }),
    optionalString("memo", { max: 500 }),
    body("bank_account_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("currency").optional().isLength({ max: 10 }),
    body("allocations").optional().isArray({ max: 200 }),
    body("allocations.*.reference_type").optional().isIn(["invoice", "purchase_receipt", "bill"]),
    body("allocations.*.reference_id").isInt({ min: 1 }),
    body("allocations.*.amount").optional().isFloat({ min: 0 }),
    body("allocations.*.amount_minor").optional().isInt({ min: 0 }),
    body("references").optional().isArray({ max: 200 }),
    body("deductions").optional().isArray({ max: 50 }),
    body("deductions.*.account_id").isInt({ min: 1 }),
    body("deductions.*.amount").optional().isFloat({ min: 0 }),
  ]),
  controller.createPaymentEntry
);

router.get("/payment-entries/:id", ...auth, validate([idParam("id")]), controller.getPaymentEntry);

router.post(
  "/payment-entries/:id/allocations",
  ...auth,
  validate([
    idParam("id"),
    body("allocations").optional().isArray({ min: 1, max: 200 }),
    body("allocations.*.reference_type").optional().isIn(["invoice", "purchase_receipt", "bill"]),
    body("allocations.*.reference_id").isInt({ min: 1 }),
    body("allocations.*.amount").optional().isFloat({ min: 0 }),
    body("allocations.*.amount_minor").optional().isInt({ min: 0 }),
    body("reference_type").optional().isIn(["invoice", "purchase_receipt", "bill"]),
    body("reference_id").optional().isInt({ min: 1 }),
    body("amount").optional().isFloat({ min: 0 }),
    body("amount_minor").optional().isInt({ min: 0 }),
  ]),
  controller.allocatePayment
);

router.delete(
  "/payment-entries/:id/allocations/:allocationId",
  ...auth,
  validate([idParam("id"), idParam("allocationId")]),
  controller.removeAllocation
);

/* -------------------------------------------------------------------------- */
/* Bank                                                                         */
/* -------------------------------------------------------------------------- */

router.get("/bank-accounts", ...auth, controller.getBankAccounts);

router.post(
  "/bank-accounts",
  ...auth,
  validate([
    requiredString("name", { max: 150 }),
    body("account_id").isInt({ min: 1 }),
    optionalString("bank_name", { max: 150 }),
    optionalString("account_number", { max: 64 }),
    optionalString("ifsc", { max: 20 }),
    optionalString("branch", { max: 150 }),
    body("currency").optional().isLength({ max: 10 }),
    body("opening_balance").optional().isFloat(),
    body("opening_date").optional().isISO8601(),
  ]),
  controller.createBankAccount
);

router.get(
  "/bank-accounts/:id/transactions",
  ...auth,
  validate([
    idParam("id"),
    query("status").optional({ values: "falsy" }).isIn(["unmatched", "matched", "reconciled"]),
    ...dateQuery,
  ]),
  controller.getBankTransactions
);

router.post(
  "/bank-accounts/:id/import",
  ...auth,
  validate([
    idParam("id"),
    body("csv").isString({ minLength: 1 }),
    body("mapping").optional().isObject(),
    optionalString("file_name", { max: 255 }),
  ]),
  controller.importStatement
);

router.get(
  "/bank-accounts/:id/suggestions",
  ...auth,
  validate([idParam("id")]),
  controller.getReconciliationSuggestions
);

router.post(
  "/bank-transactions/:id/reconcile",
  ...auth,
  validate([
    idParam("id"),
    body("payment_entry_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("journal_entry_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.reconcileTransaction
);

router.post(
  "/bank-transactions/:id/unreconcile",
  ...auth,
  validate([idParam("id")]),
  controller.unreconcileTransaction
);

router.get(
  "/bank-transactions/unmatched",
  ...auth,
  validate([query("bank_account_id").optional({ values: "falsy" }).isInt({ min: 1 })]),
  controller.getUnmatchedTransactions
);

/* -------------------------------------------------------------------------- */
/* Budgets                                                                      */
/* -------------------------------------------------------------------------- */

router.get(
  "/budgets",
  ...auth,
  validate([
    query("status").optional({ values: "falsy" }).isIn(["draft", "active", "closed"]),
    ...dateQuery,
  ]),
  controller.getBudgets
);

router.post(
  "/budgets",
  ...auth,
  validate([
    requiredString("name", { max: 150 }),
    body("period_start").isISO8601(),
    body("period_end").isISO8601(),
    body("fiscal_year_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("department_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("status").optional().isIn(["draft", "active", "closed"]),
    optionalString("notes", { max: 500 }),
    body("items").optional().isArray({ max: 200 }),
    body("items.*.account_id").isInt({ min: 1 }),
    body("items.*.planned_amount").optional().isFloat({ min: 0 }),
    body("items.*.control_action").optional().isIn(["warn", "stop", "ignore"]),
  ]),
  controller.createBudget
);

router.get("/budgets/:id", ...auth, validate([idParam("id")]), controller.getBudget);

router.delete("/budgets/:id", ...auth, validate([idParam("id")]), controller.deleteBudget);

router.post(
  "/budgets/check",
  ...auth,
  validate([
    body("account_id").isInt({ min: 1 }),
    body("amount").optional().isFloat({ min: 0 }),
    body("amount_minor").optional().isInt({ min: 0 }),
    body("date").optional().isISO8601(),
  ]),
  controller.checkBudget
);

/* -------------------------------------------------------------------------- */
/* Fiscal years and periods                                                     */
/* -------------------------------------------------------------------------- */

router.get("/fiscal-years", ...auth, controller.getFiscalYears);

router.post(
  "/fiscal-years",
  ...auth,
  validate([
    requiredString("name", { max: 64 }),
    body("start_date").isISO8601(),
    body("end_date").isISO8601(),
  ]),
  controller.createFiscalYear
);

router.post(
  "/fiscal-years/:id/close",
  ...auth,
  validate([idParam("id")]),
  controller.closeFiscalYear
);

router.get(
  "/periods",
  ...auth,
  validate([
    query("status").optional({ values: "falsy" }).isIn(["open", "locked", "closed"]),
    query("fiscal_year_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.getPeriods
);

router.post(
  "/periods",
  ...auth,
  validate([
    requiredString("name", { max: 64 }),
    body("period_start").isISO8601(),
    body("period_end").isISO8601(),
    body("fiscal_year_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("status").optional().isIn(["open", "locked", "closed"]),
    optionalString("notes", { max: 500 }),
  ]),
  controller.createPeriod
);

router.post("/periods/:id/lock", ...auth, validate([idParam("id")]), controller.lockPeriod);
router.post("/periods/:id/unlock", ...auth, validate([idParam("id")]), controller.unlockPeriod);

router.post(
  "/periods/:id/close",
  ...auth,
  validate([idParam("id")]),
  controller.closePeriod
);

router.post(
  "/periods/:id/submit-close",
  ...auth,
  validate([idParam("id"), body("post").optional().isBoolean()]),
  controller.submitPeriodClose
);

router.get(
  "/opening-balances",
  ...auth,
  validate([query("fiscal_year_id").isInt({ min: 1 })]),
  controller.getOpeningBalances
);

router.post(
  "/opening-balances",
  ...auth,
  validate([
    body("fiscal_year_id").isInt({ min: 1 }),
    body("account_id").isInt({ min: 1 }),
    body("opening_date").isISO8601(),
    body("opening_balance").optional().isFloat(),
    body("opening_balance_minor").optional().isInt(),
    optionalString("reference", { max: 191 }),
    optionalString("memo", { max: 500 }),
  ]),
  controller.saveOpeningBalance
);

/* -------------------------------------------------------------------------- */
/* Recurring journals                                                           */
/* -------------------------------------------------------------------------- */

router.get(
  "/recurring-templates",
  ...auth,
  validate([query("is_active").optional({ values: "falsy" }).isIn(["0", "1"])]),
  controller.getRecurringTemplates
);

router.post(
  "/recurring-templates",
  ...auth,
  validate([
    requiredString("name", { max: 150 }),
    body("frequency").optional().isIn(["daily", "weekly", "biweekly", "monthly"]),
    body("day_of_week").optional().isInt({ min: 0, max: 6 }),
    body("day_of_month").optional().isInt({ min: 1, max: 31 }),
    body("interval_count").optional().isInt({ min: 1, max: 52 }),
    body("start_date").isISO8601(),
    body("end_date").optional().isISO8601(),
    optionalString("memo", { max: 500 }),
    optionalString("reference", { max: 191 }),
    body("lines").isArray({ min: 2, max: 50 }),
    body("lines.*.account_id").isInt({ min: 1 }),
    body("lines.*.debit_minor").optional().isInt({ min: 0 }),
    body("lines.*.credit_minor").optional().isInt({ min: 0 }),
    body("lines.*.debit").optional().isFloat({ min: 0 }),
    body("lines.*.credit").optional().isFloat({ min: 0 }),
  ]),
  controller.createRecurringTemplate
);

router.get("/recurring-templates/:id", ...auth, validate([idParam("id")]), controller.getRecurringTemplate);

router.patch(
  "/recurring-templates/:id",
  ...auth,
  validate([
    idParam("id"),
    optionalString("name", { max: 150 }),
    body("frequency").optional().isIn(["daily", "weekly", "biweekly", "monthly"]),
    body("day_of_week").optional().isInt({ min: 0, max: 6 }),
    body("day_of_month").optional().isInt({ min: 1, max: 31 }),
    body("interval_count").optional().isInt({ min: 1, max: 52 }),
    body("start_date").optional().isISO8601(),
    body("end_date").optional().isISO8601(),
    body("is_active").optional().isBoolean(),
  ]),
  controller.updateRecurringTemplate
);

router.delete(
  "/recurring-templates/:id",
  ...auth,
  validate([idParam("id")]),
  controller.deleteRecurringTemplate
);

router.post(
  "/recurring-templates/generate",
  ...auth,
  validate([body("as_of").optional().isISO8601()]),
  controller.generateRecurringTemplates
);

/* -------------------------------------------------------------------------- */
/* Posting engine                                                               */
/* -------------------------------------------------------------------------- */

router.get(
  "/posting-rules",
  ...auth,
  validate([
    query("event_name").optional({ values: "falsy" }).isLength({ max: 64 }),
    query("is_active").optional({ values: "falsy" }).isIn(["0", "1"]),
  ]),
  controller.getPostingRules
);

router.post(
  "/posting-rules",
  ...auth,
  validate([
    body("id").optional({ values: "falsy" }).isInt({ min: 1 }),
    requiredString("event_name", { max: 64 }),
    requiredString("name", { max: 150 }),
    optionalString("debit_account_key", { max: 64 }),
    optionalString("credit_account_key", { max: 64 }),
    optionalString("tax_account_key", { max: 64 }),
    body("amount_basis").optional().isIn(["gross", "net", "tax", "tip", "total"]),
    body("tax_treatment").optional().isIn(["none", "on_gross", "on_net", "inclusive", "exclusive"]),
    body("tax_percent").optional().isFloat({ min: 0, max: 100 }),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("is_active").optional().isBoolean(),
  ]),
  controller.savePostingRule
);

router.delete("/posting-rules/:id", ...auth, validate([idParam("id")]), controller.deletePostingRule);

router.get("/account-mapping", ...auth, controller.getAccountMapping);

router.post(
  "/account-mapping",
  ...auth,
  validate([
    requiredString("logical_key", { max: 64 }),
    body("account_id").isInt({ min: 1 }),
    optionalString("description", { max: 255 }),
    body("is_active").optional().isBoolean(),
  ]),
  controller.saveAccountMapping
);

router.delete(
  "/account-mapping/:id",
  ...auth,
  validate([idParam("id")]),
  controller.deleteAccountMapping
);

/* -------------------------------------------------------------------------- */
/* Customer credit                                                               */
/* -------------------------------------------------------------------------- */

router.get(
  "/customer-credit/:phone",
  ...auth,
  validate([param("phone").isString().trim().isLength({ min: 6, max: 20 })]),
  controller.getCustomerCredit
);

router.get(
  "/customer-credit/:phone/check",
  ...auth,
  validate([
    param("phone").isString().trim().isLength({ min: 6, max: 20 }),
    query("amount").optional().isFloat({ min: 0 }),
    query("amount_minor").optional().isInt({ min: 0 }),
  ]),
  controller.checkCustomerCredit
);

router.post(
  "/customer-credit",
  ...auth,
  validate([
    body("transaction_type").isIn(["issued", "repaid", "adjusted", "written_off"]),
    body("customer_phone").isString().trim().isLength({ min: 6, max: 20 }),
    body("transaction_date").isISO8601(),
    body("amount").optional().isFloat({ min: 0 }),
    body("amount_minor").optional().isInt({ min: 0 }),
    body("customer_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    optionalString("customer_name", { max: 191 }),
    body("credit_limit").optional().isFloat({ min: 0 }),
    body("credit_limit_minor").optional().isInt({ min: 0 }),
    optionalString("reference", { max: 191 }),
    optionalString("memo", { max: 500 }),
  ]),
  controller.createCreditTransaction
);

router.post(
  "/customer-credit/:phone/limit",
  ...auth,
  validate([
    param("phone").isString().trim().isLength({ min: 6, max: 20 }),
    body("amount").optional().isFloat({ min: 0 }),
    body("amount_minor").optional().isInt({ min: 0 }),
  ]),
  controller.setCreditLimit
);

/* -------------------------------------------------------------------------- */
/* Snapshot                                                                     */
/* -------------------------------------------------------------------------- */

router.get("/snapshot", ...auth, validate(dateQuery), controller.getSnapshot);

module.exports = router;
