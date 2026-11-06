/**
 * Bank reconciliation: the CSV import, the column mapping and the suggested
 * match algorithm.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const bank = require("../../src/services/bank_reconciliation.service");

const SAMPLE = [
  "Date,Description,Reference,Amount",
  '2026-10-01,"NEFT, SALARY CREDIT",NEFT001,50000.00',
  "2026-10-03,POS SETTLEMENT,POS002,-1250.50",
].join("\n");

test("a CSV statement is parsed into headers and rows", () => {
  const document = bank.parseCsv(SAMPLE);
  assert.deepEqual(document.headers, ["date", "description", "reference", "amount"]);
  assert.equal(document.rows.length, 2);
  assert.equal(document.rows[0][0], "2026-10-01");
  assert.equal(document.rows[0][1], "NEFT, SALARY CREDIT");
});

test("the column mapping is detected from the headers", () => {
  const mapping = bank.autoDetectMapping(["date", "description", "reference", "amount"]);
  assert.equal(mapping.date, 0);
  assert.equal(mapping.description, 1);
  assert.equal(mapping.reference, 2);
  assert.equal(mapping.amount, 3);
});

test("the debit and credit columns are recognised as well", () => {
  const mapping = bank.autoDetectMapping(["txn date", "withdrawal", "deposit", "balance"]);
  assert.equal(mapping.date, 0);
  assert.equal(mapping.debit, 1);
  assert.equal(mapping.credit, 2);
  assert.equal(mapping.balance, 3);
});

test("the statement rows become signed transactions", () => {
  const document = bank.parseCsv(SAMPLE);
  const transactions = bank.mapStatementRows(document, bank.autoDetectMapping(document.headers));

  assert.equal(transactions.length, 2);
  assert.equal(transactions[0].amount_minor, 5000000);
  assert.equal(transactions[0].transaction_type, "credit");
  assert.equal(transactions[1].amount_minor, -125050);
  assert.equal(transactions[1].transaction_type, "debit");
});

test("an explicit mapping wins over the detected one", () => {
  const document = bank.parseCsv(SAMPLE);
  const transactions = bank.mapStatementRows(document, {
    date: 0,
    description: 1,
    reference: 2,
    debit: 3,
  });

  assert.equal(transactions[0].amount_minor, -5000000);
  assert.equal(transactions[0].transaction_type, "debit");
});

test("a date is normalised to the ISO format", () => {
  assert.equal(bank.normaliseDate("2026-10-01"), "2026-10-01");
  assert.equal(bank.normaliseDate("01/10/2026"), "2026-10-01");
  assert.equal(bank.normaliseDate("not a date"), null);
});

test("a transaction with the same amount, date and reference scores the highest", () => {
  const transaction = {
    id: 1,
    amount_minor: 100000,
    transaction_date: "2026-10-01",
    reference: "NEFT001",
  };
  const candidate = {
    id: 9,
    amount_minor: 100000,
    entry_date: "2026-10-01",
    reference: "NEFT001",
  };

  const scored = bank.scoreMatch(transaction, candidate);
  assert.equal(scored.score, 100);
  assert.ok(scored.reasons.includes("amount"));
  assert.ok(scored.reasons.includes("date"));
  assert.ok(scored.reasons.includes("reference"));
});

test("a transaction with a different amount scores lower", () => {
  const scored = bank.scoreMatch(
    { id: 1, amount_minor: 100000, transaction_date: "2026-10-01" },
    { id: 9, amount_minor: 50000, entry_date: "2026-10-01" }
  );
  assert.ok(scored.score < 100);
  assert.ok(scored.score > 0);
});

test("only the good matches are suggested", () => {
  const transactions = [
    { id: 1, amount_minor: 100000, transaction_date: "2026-10-01", reference: "A" },
    { id: 2, amount_minor: 999999, transaction_date: "2026-10-01", reference: "B" },
  ];
  const candidates = [
    { id: 7, amount_minor: 100000, entry_date: "2026-10-01", reference: "A" },
  ];

  const suggestions = bank.suggestMatches(transactions, candidates);
  assert.equal(suggestions.length, 1);
  assert.equal(suggestions[0].transaction_id, 1);
  assert.equal(suggestions[0].candidate_id, 7);
});

test("a candidate is never suggested twice", () => {
  const transactions = [
    { id: 1, amount_minor: 100000, transaction_date: "2026-10-01" },
    { id: 2, amount_minor: 100000, transaction_date: "2026-10-01" },
  ];
  const candidates = [{ id: 7, amount_minor: 100000, entry_date: "2026-10-01" }];

  const suggestions = bank.suggestMatches(transactions, candidates);
  assert.equal(suggestions.length, 1);
});
