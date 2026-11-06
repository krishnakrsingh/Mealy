/**
 * Fiscal periods, closing, recurring journals and the accounting audit.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const fiscalPeriod = require("../../src/services/fiscal_period.service");
const recurring = require("../../src/services/recurring_journal.service");
const accountingAudit = require("../../src/services/accounting_audit.service");
const journal = require("../../src/services/journal.service");

/* -------------------------------------------------------------------------- */
/* Fiscal periods                                                              */
/* -------------------------------------------------------------------------- */

test("the period that holds a date is found", () => {
  const periods = [
    { id: 1, name: "October", period_start: "2026-10-01", period_end: "2026-10-31", status: "open" },
    { id: 2, name: "November", period_start: "2026-11-01", period_end: "2026-11-30", status: "locked" },
  ];

  assert.equal(fiscalPeriod.findPeriodForDate(periods, "2026-10-15").id, 1);
  assert.equal(fiscalPeriod.findPeriodForDate(periods, "2026-11-15").id, 2);
  assert.equal(fiscalPeriod.findPeriodForDate(periods, "2026-12-15"), null);
});

test("a locked period is not open for postings", () => {
  assert.equal(fiscalPeriod.isPeriodOpen({ status: "open" }), true);
  assert.equal(fiscalPeriod.isPeriodOpen({ status: "locked" }), false);
  assert.equal(fiscalPeriod.isPeriodOpen({ status: "closed" }), false);
  assert.equal(fiscalPeriod.isPeriodOpen(null), true);
});

test("the close voucher closes every income and expense account", () => {
  const lines = fiscalPeriod.buildCloseVoucherLines({
    income: [{ account_id: 2, name: "Food Sales", balance_minor: 100000 }],
    expense: [{ account_id: 3, name: "Food Cost", balance_minor: 40000 }],
    retainedEarningsAccountId: 9,
  });

  assert.equal(lines.length, 3);

  const totals = journal.computeEntryTotals(lines);
  assert.equal(totals.balanced, true, "the close voucher must balance");
  assert.equal(totals.debitMinor, 100000);
  assert.equal(totals.creditMinor, 100000);
});

test("a loss is closed with a debit on the retained earnings", () => {
  const lines = fiscalPeriod.buildCloseVoucherLines({
    income: [],
    expense: [{ account_id: 3, name: "Food Cost", balance_minor: 40000 }],
    retainedEarningsAccountId: 9,
  });

  const totals = journal.computeEntryTotals(lines);
  assert.equal(totals.balanced, true);
  const retained = lines.find((line) => line.account_id === 9);
  assert.equal(retained.debit_minor, 40000);
});

test("a close voucher without a retained earnings account is refused", () => {
  assert.throws(
    () => fiscalPeriod.buildCloseVoucherLines({ income: [], expense: [] }),
    (error) => error.code === "RETAINED_EARNINGS_ACCOUNT_MISSING"
  );
});

test("the comparison period is the period right before the range", () => {
  const previous = fiscalPeriod.previousPeriod({ from: "2026-10-01", to: "2026-10-31" });
  assert.equal(previous.to, "2026-09-30");
  assert.equal(previous.from, "2026-09-01");
});

/* -------------------------------------------------------------------------- */
/* Recurring journals                                                          */
/* -------------------------------------------------------------------------- */

test("a daily template runs every day", () => {
  const next = recurring.nextOccurrence(
    { frequency: "daily", start_date: "2026-10-01" },
    "2026-10-01"
  );
  assert.equal(next, "2026-10-02");
});

test("a daily template with an interval runs every n days", () => {
  const next = recurring.nextOccurrence(
    { frequency: "daily", interval_count: 7, start_date: "2026-10-01" },
    "2026-10-01"
  );
  assert.equal(next, "2026-10-08");
});

test("a weekly template runs on its weekday", () => {
  /* 2026-10-05 is a Monday, weekday 1 */
  const next = recurring.nextOccurrence(
    { frequency: "weekly", day_of_week: 1, start_date: "2026-10-01" },
    "2026-10-05"
  );
  assert.equal(next, "2026-10-12");
});

test("a monthly template runs on its day of the month", () => {
  const next = recurring.nextOccurrence(
    { frequency: "monthly", day_of_month: 5, start_date: "2026-10-01" },
    "2026-10-05"
  );
  assert.equal(next, "2026-11-05");
});

test("a template that ended never runs again", () => {
  const next = recurring.nextOccurrence(
    { frequency: "monthly", day_of_month: 5, start_date: "2026-10-01", end_date: "2026-10-31" },
    "2026-10-05"
  );
  assert.equal(next, null);
});

test("the first run of a template is on or after its start date", () => {
  assert.equal(
    recurring.firstOccurrence({ frequency: "daily", start_date: "2026-10-01" }),
    "2026-10-01"
  );
  assert.equal(
    recurring.firstOccurrence({ frequency: "monthly", day_of_month: 5, start_date: "2026-10-01" }),
    "2026-10-05"
  );
});

test("the lines of a template must balance", () => {
  assert.throws(
    () =>
      recurring.validateTemplateLines([
        { account_id: 1, debit_minor: 1000, credit_minor: 0 },
        { account_id: 2, debit_minor: 0, credit_minor: 999 },
      ]),
    (error) => error.code === "JOURNAL_NOT_BALANCED"
  );
});

test("a template needs at least two lines", () => {
  assert.throws(
    () => recurring.validateTemplateLines([{ account_id: 1, debit_minor: 1000, credit_minor: 0 }]),
    (error) => error.code === "VALIDATION_ERROR"
  );
});

/* -------------------------------------------------------------------------- */
/* Accounting audit                                                            */
/* -------------------------------------------------------------------------- */

test("a balanced entry produces no finding", () => {
  const finding = accountingAudit.checkBalanced(
    [
      { debit: 100, credit: 0 },
      { debit: 0, credit: 100 },
    ],
    1
  );
  assert.equal(finding, null);
});

test("an unbalanced entry produces an error finding", () => {
  const finding = accountingAudit.checkBalanced(
    [
      { debit: 100, credit: 0 },
      { debit: 0, credit: 99.99 },
    ],
    1
  );
  assert.equal(finding.check_type, "unbalanced_entry");
  assert.equal(finding.severity, "error");
  assert.equal(finding.details.difference_minor, 1);
});

test("the findings are summarised per check and per severity", () => {
  const summary = accountingAudit.summariseFindings([
    { check_type: "unbalanced_entry", severity: "error" },
    { check_type: "unbalanced_entry", severity: "error" },
    { check_type: "duplicate_reference", severity: "warning" },
  ]);

  assert.equal(summary.total, 3);
  assert.equal(summary.by_check.unbalanced_entry, 2);
  assert.equal(summary.by_severity.error, 2);
  assert.equal(summary.by_severity.warning, 1);
  assert.equal(summary.passed, false);
});

test("a clean book passes every check", () => {
  const summary = accountingAudit.summariseFindings([]);
  assert.equal(summary.passed, true);
  assert.equal(summary.total, 0);
});
