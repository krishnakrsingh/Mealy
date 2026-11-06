/**
 * The payment method discounts (9.10).
 *
 * The discount is evaluated by the discount engine of A3, so the rules of the
 * engine (percentage, cap, stacking) apply unchanged — the payment method
 * discount is just a discount with the `payment_type` scope.
 */

"use strict";

const path = require("path");
const test = require("node:test");
const assert = require("node:assert/strict");

require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });

const service = require("../../src/services/payment_method_discount.service");

const LINES = [{ id: "line_0", item_id: 1, quantity: 1, unit_price_minor: 10000 }];

const PERCENT_DISCOUNT = {
  id: 11,
  tenant_id: 7,
  payment_method_id: 3,
  name: "5% off with UPI",
  type: "percentage",
  value: 5,
  max_discount_amount: null,
  min_order_amount: null,
  tax_treatment: "tax_after_discount",
  stacking_mode: "allow",
  priority: 10,
  is_active: 1,
};

test("a payment method discount becomes a discount engine definition", () => {
  const [engine] = service.toEngineDiscounts([PERCENT_DISCOUNT]);

  assert.equal(engine.scope, "payment_type");
  assert.equal(engine.application, "automatic");
  assert.equal(engine.type, "percentage");
  assert.equal(engine.value, 5);
  assert.deepEqual(engine.targets, [{ target_type: "payment_type", target_id: "3" }]);
});

test("a fixed discount is converted to minor units", () => {
  const [engine] = service.toEngineDiscounts([
    { ...PERCENT_DISCOUNT, type: "fixed", value: 50 },
  ]);
  assert.equal(engine.value_minor, 5000);
});

test("the discount applies when the guest pays with that method", () => {
  const result = service.applyPaymentMethodDiscounts({
    lines: LINES,
    discounts: [PERCENT_DISCOUNT],
    paymentMethodId: 3,
  });

  assert.equal(result.applied.length, 1);
  assert.equal(result.applied[0].discount_id, 11);
  assert.equal(result.applied[0].scope, "payment_type");
  assert.equal(result.totals.discount_minor, 500, "5% of 100.00 is 5.00");
  assert.equal(result.totals.net_minor, 9500);
});

test("the discount does not apply with another payment method", () => {
  const result = service.applyPaymentMethodDiscounts({
    lines: LINES,
    discounts: [PERCENT_DISCOUNT],
    paymentMethodId: 4,
  });

  assert.equal(result.applied.length, 0, "the discount must not apply");
  assert.equal(result.totals.discount_minor, 0);
  assert.ok(
    result.rejected.some((r) => r.reason === "NO_ELIGIBLE_LINES"),
    "the engine must reject the discount"
  );
});

test("a fixed payment method discount gives exactly its amount", () => {
  const result = service.applyPaymentMethodDiscounts({
    lines: LINES,
    discounts: [{ ...PERCENT_DISCOUNT, type: "fixed", value: 30 }],
    paymentMethodId: 3,
  });

  assert.equal(result.totals.discount_minor, 3000);
  assert.equal(result.totals.net_minor, 7000);
});

test("an inactive discount never applies", () => {
  const result = service.applyPaymentMethodDiscounts({
    lines: LINES,
    discounts: [{ ...PERCENT_DISCOUNT, is_active: 0 }],
    paymentMethodId: 3,
  });

  assert.equal(result.applied.length, 0);
  assert.equal(result.totals.discount_minor, 0);
  assert.ok(result.rejected.some((r) => r.reason === "INACTIVE"));
});

test("the discount never takes more than the order is worth", () => {
  const result = service.applyPaymentMethodDiscounts({
    lines: [{ id: "line_0", quantity: 1, unit_price_minor: 100 }],
    discounts: [{ ...PERCENT_DISCOUNT, type: "fixed", value: 50 }],
    paymentMethodId: 3,
  });

  assert.equal(result.totals.discount_minor, 100);
  assert.equal(result.totals.net_minor, 0);
});

test("the payment method is attached to every line", () => {
  const lines = service.withPaymentMethod(LINES, 3);
  assert.equal(lines[0].payment_type_id, "3");
  assert.deepEqual(service.withPaymentMethod(LINES, null)[0].payment_type_id, null);
  /* the original lines are not mutated */
  assert.equal(LINES[0].payment_type_id, undefined);
});
