/**
 * Deposits / prepayments on order (1.25) + reservation prepayment (7.10) —
 * pure unit tests.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const { computeDue, reconcileDeposits } = require("../../src/services/deposit.service");

/* -------------------------------------------------------------------------- */
/* The due amount                                                             */
/* -------------------------------------------------------------------------- */

test("the due amount is the bill total minus the held deposits", () => {
  assert.equal(computeDue(100000, 25000), 75000);
  assert.equal(computeDue(100000, 100000), 0);
});

test("deposits never push the bill negative", () => {
  assert.equal(computeDue(20000, 30000), 0);
  assert.equal(computeDue(-100, 500), 0);
});

/* -------------------------------------------------------------------------- */
/* Reconciliation                                                             */
/* -------------------------------------------------------------------------- */

test("a single held deposit is applied when the payment covers it", () => {
  const plan = reconcileDeposits([{ id: 1, amount: 50.0, status: "held" }], 5000);
  assert.deepEqual(plan.applied_ids, [1]);
  assert.equal(plan.applied_minor, 5000);
});

test("deposits larger than the payment are not applied yet", () => {
  const plan = reconcileDeposits([{ id: 1, amount: 50.0, status: "held" }], 4000);
  assert.deepEqual(plan.applied_ids, []);
  assert.equal(plan.applied_minor, 0);
  assert.equal(plan.overpaid_minor, 4000, "the whole payment is still free tender");
});

test("held deposits are consumed in order within the payment budget", () => {
  const plan = reconcileDeposits(
    [
      { id: 1, amount: 30.0, status: "held" },
      { id: 2, amount: 50.0, status: "held" },
      { id: 3, amount: 20.0, status: "held" },
    ],
    8000
  );
  /* ₹80 (8000 minor) covers ₹30 and ₹50 exactly; the ₹20 stays held */
  assert.deepEqual(plan.applied_ids, [1, 2]);
  assert.equal(plan.applied_minor, 8000);
  assert.equal(plan.overpaid_minor, 0);
});

test("a deposit one paise beyond the budget stays held", () => {
  const plan = reconcileDeposits(
    [
      { id: 1, amount: 30.0, status: "held" },
      { id: 3, amount: 20.0, status: "held" },
    ],
    4000
  );
  /* one paise short of the ₹20 → only the ₹30 is applied */
  assert.deepEqual(plan.applied_ids, [1]);
  assert.equal(plan.applied_minor, 3000);
});

test("already applied or refunded deposits are ignored", () => {
  const plan = reconcileDeposits(
    [
      { id: 1, amount: 30.0, status: "applied" },
      { id: 2, amount: 20.0, status: "refunded" },
      { id: 3, amount: 10.0, status: "held" },
    ],
    1000
  );
  assert.deepEqual(plan.applied_ids, [3]);
  assert.equal(plan.applied_minor, 1000);
});

/* -------------------------------------------------------------------------- */
/* Reconciliation at payment time (the reservation hand-off)                  */
/* -------------------------------------------------------------------------- */

test("a reservation deposit attached to the order reconciles like any other", () => {
  /* the reservation prepayment becomes a held deposit; when the guest's bill
     is paid the deposit is consumed exactly in order */
  const deposits = [
    { id: 10, amount: 500.0, status: "held" }, // the reservation prepayment
    { id: 11, amount: 200.0, status: "held" }, // a booking-day top-up
  ];
  const plan = reconcileDeposits(deposits, 70000);
  assert.deepEqual(plan.applied_ids, [10, 11]);
  assert.equal(plan.applied_minor, 70000);
});
