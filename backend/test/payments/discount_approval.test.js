/**
 * Discount approvals are enforced server-side (MON-06).
 *
 * A discount that needs approval is never quietly applied and billed:
 *
 *   - a cashier applying it gets DISCOUNT_APPROVAL_REQUIRED, never a bill;
 *   - a manager needs a reason, or the checkout is refused;
 *   - non-managers are capped to a configurable percent of the basket in
 *     total manual discounts.
 *
 * The checkout refuses the whole sale (and writes nothing) when the gate
 * fires, which is why these are pure unit tests of the gate plus a source
 * assertion that it runs before any row is written.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });

const { assertDiscountApproval } = require("../../src/services/pos.service");
const { AppError } = require("../../src/utils/errors");

const APPROVAL_NEEDING = {
  applied: [
    { discount_id: 11, needs_approval: true, amount_minor: 5000, scope: "order" },
  ],
  totals: { gross_minor: 100000 },
};

const ORDINARY = {
  applied: [
    { discount_id: 12, needs_approval: false, amount_minor: 2000, scope: "order" },
  ],
  totals: { gross_minor: 100000 },
};

test("a cashier cannot complete a bill built on a manager-approval discount", () => {
  assert.throws(
    () => assertDiscountApproval(APPROVAL_NEEDING, { isManager: false, discountIds: [11] }),
    (error) => error instanceof AppError && error.code === "DISCOUNT_APPROVAL_REQUIRED" && error.status === 403
  );
});

test("a manager may approve the same discount, but only with a reason", () => {
  assert.throws(
    () => assertDiscountApproval(APPROVAL_NEEDING, { isManager: true, discountIds: [11], reasonId: null }),
    (error) => error instanceof AppError && error.code === "DISCOUNT_REASON_REQUIRED" && error.status === 400
  );

  assert.doesNotThrow(() =>
    assertDiscountApproval(APPROVAL_NEEDING, { isManager: true, discountIds: [11], reasonId: 7 })
  );
});

test("an ordinary discount is unaffected by the approval gate", () => {
  assert.doesNotThrow(() => assertDiscountApproval(ORDINARY, { isManager: false, discountIds: [12] }));
  assert.doesNotThrow(() => assertDiscountApproval(ORDINARY, { isManager: false, discountIds: [] }));
});

test("a cashier's manual discount is capped as a percent of the basket", () => {
  /* 60 of 100.00 gross (60%) — far beyond a 10% cap */
  const bigManual = {
    applied: [{ discount_id: 12, needs_approval: false, amount_minor: 6000, scope: "order" }],
    totals: { gross_minor: 10000 },
  };
  assert.throws(
    () => assertDiscountApproval(bigManual, { isManager: false, discountIds: [12], cashierCapPercent: 10 }),
    (error) => error instanceof AppError && error.code === "DISCOUNT_EXCEEDS_CASHIER_CAP" && error.status === 403
  );
});

test("automatic discounts do not count against a cashier's manual cap", () => {
  /* the same amount, but it is not a manual (requested) discount */
  const bigAuto = {
    applied: [{ discount_id: 12, needs_approval: false, amount_minor: 6000, scope: "order" }],
    totals: { gross_minor: 10000 },
  };
  assert.doesNotThrow(() =>
    assertDiscountApproval(bigAuto, { isManager: false, discountIds: [], cashierCapPercent: 10 })
  );
});

test("a cashier-approved discount stays inside the cap", () => {
  /* 5 of 100.00 gross (5%) */
  const small = {
    applied: [{ discount_id: 12, needs_approval: false, amount_minor: 500, scope: "order" }],
    totals: { gross_minor: 10000 },
  };
  assert.doesNotThrow(() => assertDiscountApproval(small, { isManager: false, discountIds: [12], cashierCapPercent: 10 }));
});

test("a zero or negative cap disables the cashier limit entirely", () => {
  const big = {
    applied: [{ discount_id: 12, needs_approval: false, amount_minor: 9000, scope: "order" }],
    totals: { gross_minor: 10000 },
  };
  assert.doesNotThrow(() => assertDiscountApproval(big, { isManager: false, discountIds: [12], cashierCapPercent: -1 }));
});

test("the gate runs inside the checkout before anything is written", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "..", "..", "src", "services", "pos.service.js"),
    "utf8"
  );

  const gateIndex = source.indexOf("assertDiscountApproval(evaluation");
  const persistIndex = source.indexOf("return withTransaction(");

  assert.ok(gateIndex !== -1, "the checkout must call assertDiscountApproval");
  assert.ok(persistIndex !== -1, "the checkout must persist inside a transaction");
  assert.ok(gateIndex < persistIndex, "the approval gate must run before the transaction opens");
});
