/**
 * Journal entries — the double-entry invariants.
 *
 * The most important rule of the whole accounting layer: a journal entry is
 * balanced to the last paisa. A one-paise imbalance must be rejected.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const journal = require("../../src/services/journal.service");

test("a balanced entry passes the validation", () => {
  const lines = [
    { account_id: 1, debit_minor: 12345, credit_minor: 0 },
    { account_id: 2, debit_minor: 0, credit_minor: 12345 },
  ];

  const totals = journal.computeEntryTotals(lines);
  assert.equal(totals.debitMinor, 12345);
  assert.equal(totals.creditMinor, 12345);
  assert.equal(totals.differenceMinor, 0);
  assert.equal(totals.balanced, true);
});

test("a one-paise imbalance is rejected", () => {
  const lines = [
    { account_id: 1, debit_minor: 10000, credit_minor: 0 },
    { account_id: 2, debit_minor: 0, credit_minor: 9999 },
  ];

  const totals = journal.computeEntryTotals(lines);
  assert.equal(totals.differenceMinor, 1);
  assert.equal(totals.balanced, false);

  assert.throws(
    () => journal.assertBalanced(lines),
    (error) => {
      assert.equal(error.status, 400);
      assert.equal(error.code, "JOURNAL_NOT_BALANCED");
      assert.equal(error.meta.difference_minor, 1);
      return true;
    }
  );
});

test("a one-paise imbalance is rejected by the line validator too", () => {
  assert.throws(
    () =>
      journal.validateJournalLines([
        { account_id: 1, debit_minor: 5000, credit_minor: 0 },
        { account_id: 2, debit_minor: 0, credit_minor: 4999 },
      ]),
    (error) => error.code === "JOURNAL_NOT_BALANCED"
  );
});

test("a large amount survives the round trip to the paisa", () => {
  const lines = [
    { account_id: 1, debit_minor: 999999999, credit_minor: 0 },
    { account_id: 2, debit_minor: 0, credit_minor: 999999999 },
  ];
  const totals = journal.computeEntryTotals(lines);
  assert.equal(totals.balanced, true);
  assert.equal(totals.debitMinor, 999999999);
});

test("an entry needs at least two lines", () => {
  assert.throws(
    () => journal.validateJournalLines([{ account_id: 1, debit_minor: 100, credit_minor: 0 }]),
    (error) => error.code === "JOURNAL_TOO_FEW_LINES"
  );
});

test("a line cannot carry a debit and a credit at the same time", () => {
  assert.throws(
    () =>
      journal.validateJournalLines([
        { account_id: 1, debit_minor: 100, credit_minor: 100 },
        { account_id: 2, debit_minor: 0, credit_minor: 200 },
      ]),
    (error) => error.code === "JOURNAL_INVALID_LINE"
  );
});

test("a line without an amount is rejected", () => {
  assert.throws(
    () =>
      journal.validateJournalLines([
        { account_id: 1, debit_minor: 0, credit_minor: 0 },
        { account_id: 2, debit_minor: 0, credit_minor: 200 },
      ]),
    (error) => error.code === "JOURNAL_INVALID_LINE"
  );
});

test("a line without an account is rejected", () => {
  assert.throws(
    () =>
      journal.validateJournalLines([
        { account_id: null, debit_minor: 200, credit_minor: 0 },
        { account_id: 2, debit_minor: 0, credit_minor: 200 },
      ]),
    (error) => error.code === "JOURNAL_INVALID_LINE"
  );
});

test("major-unit amounts are converted to the paisa", () => {
  const lines = [
    { account_id: 1, debit: 100.01, credit: 0 },
    { account_id: 2, debit: 0, credit: 100.01 },
  ];
  const totals = journal.computeEntryTotals(lines);
  assert.equal(totals.debitMinor, 10001);
  assert.equal(totals.balanced, true);
});

test("the reversal of an entry swaps the debits and the credits", () => {
  const lines = [
    { account_id: 1, debit_minor: 500, credit_minor: 0 },
    { account_id: 2, debit_minor: 0, credit_minor: 500 },
  ];

  const reversal = journal.buildReversalLines(lines);
  assert.equal(reversal[0].debit_minor, 0);
  assert.equal(reversal[0].credit_minor, 500);
  assert.equal(reversal[1].debit_minor, 500);
  assert.equal(reversal[1].credit_minor, 0);

  const totals = journal.computeEntryTotals(reversal);
  assert.equal(totals.balanced, true);
});

test("the lifecycle is draft -> submitted -> posted and a posted entry is never cancelled", () => {
  assert.equal(journal.nextJournalStatus("draft", "submit"), "submitted");
  assert.equal(journal.nextJournalStatus("submitted", "post"), "posted");

  assert.throws(
    () => journal.nextJournalStatus("draft", "post"),
    (error) => error.code === "JOURNAL_INVALID_TRANSITION"
  );
  assert.throws(
    () => journal.nextJournalStatus("submitted", "submit"),
    (error) => error.code === "JOURNAL_INVALID_TRANSITION"
  );
  assert.throws(
    () => journal.nextJournalStatus("cancelled", "cancel"),
    (error) => error.code === "JOURNAL_INVALID_TRANSITION"
  );
});

test("the period of a date is its year and month", () => {
  assert.equal(journal.periodOf("2026-10-22"), "2026-10");
  assert.equal(journal.periodOf("2026-01-01"), "2026-01");
  assert.equal(journal.dateOf("2026-10-22T10:00:00.000Z"), "2026-10-22");
});

test("the journal statuses are the four states of the lifecycle", () => {
  assert.deepEqual(journal.JOURNAL_STATUSES, ["draft", "submitted", "posted", "cancelled"]);
});
