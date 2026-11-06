/**
 * Discount approval gate (MON-06).
 *
 * The rule: a discount that needs approval is never quietly applied and
 * billed. The gate is a *hard* refusal, not a silent clamp:
 *
 *   - a cashier touching a needs-approval discount gets
 *     403 DISCOUNT_APPROVAL_REQUIRED;
 *   - a manager can pass, but only with a reason id;
 *   - a discount whose reason requires a manager (discount_reasons.
 *     requires_manager) is treated exactly the same way;
 *   - a non-manager's combined *manual* discounts are capped at
 *     CASHIER_MAX_DISCOUNT_PERCENT percent of the gross bill; automatic
 *     (system) discounts are never counted against the cap;
 *   - an applied discount that an *automatic* rule produced is never
 *     blocked for a cashier.
 *
 * The offline outbox replays through the same checkout endpoint, so it
 * inherits the gate. A queued sale carrying an approval-required discount
 * is refused on replay and surfaced as a conflict.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const path = require("path");

/* `src/services/pos.service` pulls in the query layer — dotenv first. */
require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });

const { evaluateDiscounts } = require("../../src/services/discount_engine.service");
const pos = require("../../src/services/pos.service");
const { AppError } = require("../../src/utils/errors");

function line() {
  return {
    id: "line_0",
    item_id: 1,
    category_id: 1,
    table_id: null,
    order_type: "dine_in",
    quantity: 2,
    unit_price_minor: 50_000, // ₹500
    tax_rate: 5,
    tax_type: "exclusive",
    payment_type_id: null,
  };
}

function managerDiscount(overrides = {}) {
  return {
    id: 9,
    name: "Manager 50% off",
    type: "percentage",
    scope: "order",
    application: "manual",
    stacking_mode: "allow",
    priority: 1,
    value: 50,
    requires_approval: true,
    tax_treatment: "tax_after_discount",
    targets: [{ target_type: "order_type", target_id: "dine_in" }],
    ...overrides,
  };
}

function normalDiscount(overrides = {}) {
  return {
    id: 7,
    name: "Regular 15% off",
    type: "percentage",
    scope: "order",
    application: "manual",
    stacking_mode: "allow",
    priority: 1,
    value: 15,
    requires_approval: false,
    tax_treatment: "tax_after_discount",
    targets: [{ target_type: "order_type", target_id: "dine_in" }],
    ...overrides,
  };
}

function grade(totalAmountMinor) {
  return {
    line_base: [{ id: "line_0" }],
    gross_minor: totalAmountMinor,
    discount_minor: 0,
    total_minor: totalAmountMinor,
  };
}

function evaluationWith(discounts, options = {}) {
  const evaluation = evaluateDiscounts({
    lines: [line()],
    discounts,
    now: new Date(),
    context: { isManager: options.isManager || false, manualDiscountIds: options.manualIds || discounts.map((d) => d.id) },
  });
  evaluation.totals = grade(100_000); // ₹1000 gross
  return evaluation;
}

function assertThrowsCode(fn, code) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof AppError, "a typed AppError is thrown");
    assert.equal(error.code, code);
    assert.equal(error.status, 403);
    return true;
  });
}

test("a cashier cannot use a needs-approval discount", () => {
  assertThrowsCode(
    () => pos.assertDiscountApproval(evaluationWith([managerDiscount()], {}), {
      isManager: false,
      discountIds: [9],
      reasonId: 1,
    }),
    "DISCOUNT_APPROVAL_REQUIRED"
  );
});

test("the same discount passes for a manager with a reason", () => {
  pos.assertDiscountApproval(evaluationWith([managerDiscount()], {}), {
    isManager: true,
    discountIds: [9],
    reasonId: 42,
  });
});

test("a manager without a reason is refused", () => {
  assert.throws(
    () =>
      pos.assertDiscountApproval(evaluationWith([managerDiscount()], {}), {
        isManager: true,
        discountIds: [9],
        reasonId: null,
      }),
    (error) => {
      assert.equal(error.code, "DISCOUNT_REASON_REQUIRED");
      assert.equal(error.status, 400);
      return true;
    }
  );
});

test("a cashier cap caps combined manual discounts at 10% of the gross", () => {
  const evaluation = evaluationWith([normalDiscount()]);
  /* 15% of ₹1000 = ₹150 > ₹100 cap */
  const manualMinor = evaluation.applied.reduce((s, a) => s + a.amount_minor, 0);
  assert.ok(manualMinor > 10_000, "the fixture discount must exceed the cap");

  assertThrowsCode(
    () => pos.assertDiscountApproval(evaluation, {
      isManager: false,
      discountIds: [7],
    }),
    "DISCOUNT_EXCEEDS_CASHIER_CAP"
  );
});

test("a cashier within the cap passes", () => {
  const evaluation = evaluationWith([normalDiscount({ value: 5 })]);
  pos.assertDiscountApproval(evaluation, { isManager: false, discountIds: [7] });
});

test("automatic discounts never count against the cashier cap", () => {
  const evaluation = evaluationWith([normalDiscount({ application: "automatic" })], { manualIds: [] });
  pos.assertDiscountApproval(evaluation, { isManager: false, discountIds: [] });
});

test("a zero cashier cap blocks any manual discount for a cashier", () => {
  const evaluation = evaluationWith([normalDiscount({ value: 1 })]);
  assertThrowsCode(
    () => pos.assertDiscountApproval(evaluation, { isManager: false, discountIds: [7], cashierCapPercent: 0 }),
    "DISCOUNT_EXCEEDS_CASHIER_CAP"
  );
});

test("a manager is never capped", () => {
  const evaluation = evaluationWith([managerDiscount({ value: 90 })], {});
  pos.assertDiscountApproval(evaluation, { isManager: true, discountIds: [9], reasonId: 5 });
});

test("the reason-limit capping happens in the engine, not in the gate", () => {
  const reasonMax = {
    id: 1,
    reason: "Birthday",
    requires_manager: false,
    max_percent: 5,
    max_amount: null,
    is_active: true,
  };
  const evaluation = evaluateDiscounts({
    lines: [line()],
    discounts: [normalDiscount()],
    now: new Date(),
    context: { isManager: false, reason: reasonMax, manualDiscountIds: ["7"] },
  });
  assert.ok(!evaluation.applied[0].needs_approval, "the reason is not manager-gated");
  /* the limit caps the discount: ₹1000 * 5% ≤ ₹10 000 */
  assert.ok(evaluation.applied[0].amount_minor <= 10_000);
});

test("a manager-gated reason pushes the discount into needs_approval", () => {
  const reasonGate = {
    id: 2,
    reason: "VIP comp",
    requires_manager: true,
    max_percent: null,
    max_amount: null,
    is_active: true,
  };
  const evaluation = evaluateDiscounts({
    lines: [line()],
    discounts: [normalDiscount()],
    now: new Date(),
    context: { isManager: false, reason: reasonGate, manualDiscountIds: ["7"] },
  });
  assert.ok(evaluation.applied[0].needs_approval, "a manager-gated reason must need approval");

  assertThrowsCode(
    () => pos.assertDiscountApproval(evaluation, { isManager: false, discountIds: [7], reasonId: 2 }),
    "DISCOUNT_APPROVAL_REQUIRED"
  );
});
