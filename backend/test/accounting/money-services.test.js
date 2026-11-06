/**
 * Payment entries (AR / AP), allocation, budgets, customer credit and
 * expenses — the money that never goes through a journal entry.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const paymentEntry = require("../../src/services/payment_entry.service");
const budget = require("../../src/services/budget.service");
const customerCredit = require("../../src/services/customer_credit.service");
const expense = require("../../src/services/expense.service");

/* -------------------------------------------------------------------------- */
/* Payment entries                                                             */
/* -------------------------------------------------------------------------- */

test("a receipt needs an amount and an account", () => {
  assert.throws(
    () => paymentEntry.validatePaymentEntry({ entry_type: "receive", account_id: 1 }),
    (error) => error.code === "VALIDATION_ERROR"
  );
  assert.throws(
    () => paymentEntry.validatePaymentEntry({ entry_type: "receive", amount: 100 }),
    (error) => error.code === "VALIDATION_ERROR"
  );
});

test("the amount of a payment entry is kept in the paisa", () => {
  const payment = paymentEntry.validatePaymentEntry({
    entry_type: "receive",
    amount: 100.05,
    account_id: 1,
    party_name: "Ravi",
  });
  assert.equal(payment.amount_minor, 10005);
});

test("a transfer needs two different accounts", () => {
  assert.throws(
    () => paymentEntry.validatePaymentEntry({ entry_type: "transfer", amount: 100, account_id: 1 }),
    (error) => error.code === "VALIDATION_ERROR"
  );
  assert.throws(
    () =>
      paymentEntry.validatePaymentEntry({
        entry_type: "transfer",
        amount: 100,
        account_id: 1,
        counter_account_id: 1,
      }),
    (error) => error.code === "VALIDATION_ERROR"
  );
});

test("the allocations of a payment may not exceed the payment", () => {
  const allocations = [
    { reference_type: "invoice", reference_id: 1, amount_minor: 6000 },
    { reference_type: "invoice", reference_id: 2, amount_minor: 6000 },
  ];
  assert.throws(
    () => paymentEntry.validateAllocations(10000, allocations),
    (error) => error.code === "ALLOCATION_EXCEEDS_PAYMENT"
  );
});

test("a payment can be allocated across several invoices", () => {
  const allocations = [
    { reference_type: "invoice", reference_id: 1, amount_minor: 6000 },
    { reference_type: "invoice", reference_id: 2, amount_minor: 4000 },
  ];
  const validated = paymentEntry.validateAllocations(10000, allocations);
  assert.equal(validated.length, 2);
  assert.equal(paymentEntry.computeUnallocated(10000, validated), 0);
});

test("the unallocated part of a payment is reported", () => {
  const allocations = [{ reference_type: "invoice", reference_id: 1, amount_minor: 2500 }];
  assert.equal(paymentEntry.computeUnallocated(10000, allocations), 7500);
});

test("the journal lines of a receipt debit the cash and credit the receivable", () => {
  const payment = paymentEntry.validatePaymentEntry({
    entry_type: "receive",
    amount: 1000,
    account_id: 101,
    party_name: "Ravi",
  });

  const lines = paymentEntry.buildPaymentJournalLines(payment, { receivableAccountId: 401 });
  assert.equal(lines.length, 2);
  assert.equal(lines[0].account_id, 101);
  assert.equal(lines[0].debit_minor, 100000);
  assert.equal(lines[1].account_id, 401);
  assert.equal(lines[1].credit_minor, 100000);
});

test("the journal lines of a transfer move the money between the two accounts", () => {
  const payment = paymentEntry.validatePaymentEntry({
    entry_type: "transfer",
    amount: 500,
    account_id: 101,
    counter_account_id: 102,
  });

  const lines = paymentEntry.buildPaymentJournalLines(payment);
  assert.equal(lines[0].account_id, 102);
  assert.equal(lines[0].debit_minor, 50000);
  assert.equal(lines[1].account_id, 101);
  assert.equal(lines[1].credit_minor, 50000);
});

/* -------------------------------------------------------------------------- */
/* Budgets                                                                     */
/* -------------------------------------------------------------------------- */

test("a spend within the budget is allowed", () => {
  const verdict = budget.evaluateBudgetControl({
    plannedMinor: 100000,
    spentMinor: 20000,
    incomingMinor: 30000,
    controlAction: "warn",
  });
  assert.equal(verdict.allowed, true);
  assert.equal(verdict.overByMinor, 0);
  assert.equal(verdict.severity, "none");
});

test("a spend over the budget is warned about", () => {
  const verdict = budget.evaluateBudgetControl({
    plannedMinor: 100000,
    spentMinor: 80000,
    incomingMinor: 30000,
    controlAction: "warn",
  });
  assert.equal(verdict.allowed, true);
  assert.equal(verdict.overByMinor, 10000);
  assert.equal(verdict.severity, "warning");
});

test("a spend over the budget is stopped when the control action says so", () => {
  const verdict = budget.evaluateBudgetControl({
    plannedMinor: 100000,
    spentMinor: 80000,
    incomingMinor: 30000,
    controlAction: "stop",
  });
  assert.equal(verdict.allowed, false);
  assert.equal(verdict.severity, "error");
});

test("the ignore control action never blocks a spend", () => {
  const verdict = budget.evaluateBudgetControl({
    plannedMinor: 100000,
    spentMinor: 80000,
    incomingMinor: 30000,
    controlAction: "ignore",
  });
  assert.equal(verdict.allowed, true);
  assert.equal(verdict.overByMinor, 0);
});

test("a budget without a planned amount never blocks a spend", () => {
  const verdict = budget.evaluateBudgetControl({
    plannedMinor: 0,
    spentMinor: 0,
    incomingMinor: 1000,
    controlAction: "stop",
  });
  assert.equal(verdict.allowed, true);
});

/* -------------------------------------------------------------------------- */
/* Customer credit                                                             */
/* -------------------------------------------------------------------------- */

test("the credit balance is the issued credit minus the repayments", () => {
  const totals = customerCredit.computeCreditBalance([
    { transaction_type: "issued", amount_minor: 50000 },
    { transaction_type: "repaid", amount_minor: 20000 },
  ]);
  assert.equal(totals.balance_minor, 30000);
  assert.equal(totals.issued_minor, 50000);
  assert.equal(totals.repaid_minor, 20000);
});

test("the credit limit of the customer is carried by the ledger", () => {
  const totals = customerCredit.computeCreditBalance([
    { transaction_type: "issued", amount_minor: 50000, credit_limit: 800 },
  ]);
  assert.equal(totals.limit_minor, 80000);
});

test("a sale within the credit limit is allowed", () => {
  const verdict = customerCredit.evaluateCredit({
    balanceMinor: 20000,
    limitMinor: 50000,
    incomingMinor: 30000,
  });
  assert.equal(verdict.allowed, true);
  assert.equal(verdict.available_minor, 30000);
});

test("a sale beyond the credit limit is refused", () => {
  const verdict = customerCredit.evaluateCredit({
    balanceMinor: 20000,
    limitMinor: 50000,
    incomingMinor: 40000,
  });
  assert.equal(verdict.allowed, false);
  assert.equal(verdict.over_by_minor, 10000);
});

test("a customer without a credit limit cannot buy on credit", () => {
  const verdict = customerCredit.evaluateCredit({
    balanceMinor: 0,
    limitMinor: 0,
    incomingMinor: 100,
  });
  assert.equal(verdict.allowed, false);
});

test("a credit transaction needs a type, a phone and an amount", () => {
  assert.throws(
    () => customerCredit.validateCreditTransaction({ customer_phone: "999", transaction_date: "2026-01-01" }),
    (error) => error.code === "VALIDATION_ERROR"
  );
  assert.throws(
    () =>
      customerCredit.validateCreditTransaction({
        transaction_type: "issued",
        customer_phone: "9999999999",
        transaction_date: "2026-01-01",
        amount: 0,
      }),
    (error) => error.code === "VALIDATION_ERROR"
  );
});

/* -------------------------------------------------------------------------- */
/* Expenses                                                                    */
/* -------------------------------------------------------------------------- */

test("an expense needs a category, a date and an amount", () => {
  assert.throws(
    () => expense.validateExpense({ amount: 100, expense_date: "2026-01-01" }),
    (error) => error.code === "VALIDATION_ERROR"
  );
  assert.throws(
    () => expense.validateExpense({ category: "Rent", amount: 100 }),
    (error) => error.code === "VALIDATION_ERROR"
  );
  assert.throws(
    () => expense.validateExpense({ category: "Rent", amount: 0, expense_date: "2026-01-01" }),
    (error) => error.code === "VALIDATION_ERROR"
  );
});

test("an expense without an outlet belongs to the head office", () => {
  const normalised = expense.validateExpense({
    category: "Rent",
    amount: 100,
    expense_date: "2026-01-01",
  });
  assert.equal(normalised.scope, "head_office");
});

test("the monthly summary groups the expenses by month", () => {
  const months = expense.summariseMonthlyExpenses([
    { expense_date: "2026-01-05", amount_minor: 1000 },
    { expense_date: "2026-01-20", amount_minor: 2000 },
    { expense_date: "2026-02-03", amount_minor: 500 },
  ]);

  assert.equal(months.length, 2);
  assert.equal(months[0].period, "2026-01");
  assert.equal(months[0].amount_minor, 3000);
  assert.equal(months[0].count, 2);
  assert.equal(months[1].period, "2026-02");
});

test("the attribution splits the head office from the outlets", () => {
  const attribution = expense.summariseAttribution([
    { scope: "head_office", amount_minor: 1000, outlet_id: null },
    { scope: "outlet", amount_minor: 2000, outlet_id: 5 },
    { scope: "outlet", amount_minor: 500, outlet_id: 6 },
  ]);

  assert.equal(attribution.head_office_minor, 1000);
  assert.equal(attribution.outlet_minor, 2500);
  assert.equal(attribution.by_outlet.length, 2);
});
