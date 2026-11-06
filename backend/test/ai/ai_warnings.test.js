/**
 * The smart-warning rules engine.
 *
 * The rules are pure functions, so they are tested directly.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const warnings = require("../../src/services/ai_warnings.service");

test("a price far below the last sale price is reported", () => {
  const found = warnings.rulePriceBelowLastSale({ price: 60, lastSalePrice: 100 });
  assert.equal(found.length, 1);
  assert.equal(found[0].code, "price_below_last_sale");
  assert.match(found[0].message, /40%/);
  assert.equal(found[0].context.dropPercent, 40);
});

test("a price close to the last sale price is not reported", () => {
  assert.deepEqual(warnings.rulePriceBelowLastSale({ price: 95, lastSalePrice: 100 }), []);
  assert.deepEqual(warnings.rulePriceBelowLastSale({ price: 60 }), []);
  assert.deepEqual(warnings.rulePriceBelowLastSale({ price: 60, lastSalePrice: 0 }), []);
});

test("a customer over their credit limit is reported", () => {
  const found = warnings.ruleCreditLimitExceeded({ creditLimit: 500, outstandingBalance: 900 });
  assert.equal(found.length, 1);
  assert.equal(found[0].code, "credit_limit_exceeded");
  assert.equal(found[0].severity, "critical");
});

test("a customer inside their credit limit is not reported", () => {
  assert.deepEqual(warnings.ruleCreditLimitExceeded({ creditLimit: 500, outstandingBalance: 100 }), []);
  assert.deepEqual(warnings.ruleCreditLimitExceeded({ outstandingBalance: 900 }), []);
});

test("the third void by the same user inside the window is reported", () => {
  const found = warnings.ruleRepeatedVoids({ voidCount: 3 });
  assert.equal(found.length, 1);
  assert.equal(found[0].code, "repeated_voids");
  assert.match(found[0].message, /3rd void/);
});

test("two voids are not a pattern", () => {
  assert.deepEqual(warnings.ruleRepeatedVoids({ voidCount: 2 }), []);
});

test("stock that goes negative is reported", () => {
  const found = warnings.ruleNegativeStock({ stockQuantity: 1, quantityChange: -3 });
  assert.equal(found.length, 1);
  assert.equal(found[0].code, "negative_stock");
  assert.equal(found[0].context.remainingStock, -2);
});

test("stock that stays positive is not reported", () => {
  assert.deepEqual(warnings.ruleNegativeStock({ stockQuantity: 5, quantityChange: -3 }), []);
});

test("an excessive discount is reported", () => {
  const found = warnings.ruleExcessiveDiscount({ discountPercent: 75 });
  assert.equal(found.length, 1);
  assert.equal(found[0].code, "excessive_discount");
  assert.equal(found[0].severity, "warning");
  assert.equal(warnings.ruleExcessiveDiscount({ discountPercent: 120 })[0].severity, "critical");
});

test("an impossible amount is reported", () => {
  assert.equal(warnings.ruleImpossibleAmount({ amount: -5 })[0].code, "impossible_amount");
  assert.equal(warnings.ruleImpossibleAmount({ amount: 99999999 })[0].code, "impossible_amount");
  assert.deepEqual(warnings.ruleImpossibleAmount({ amount: 500 }), []);
});

test("a transaction outside the business hours is reported", () => {
  const found = warnings.ruleOffHoursSale({ hour: 3 });
  assert.equal(found.length, 1);
  assert.equal(found[0].code, "off_hours_sale");
  assert.deepEqual(warnings.ruleOffHoursSale({ hour: 13 }), []);
});

test("a duplicate payment is reported", () => {
  const found = warnings.ruleDuplicatePayment({ duplicatePayment: true });
  assert.equal(found.length, 1);
  assert.equal(found[0].code, "duplicate_payment");
  assert.deepEqual(warnings.ruleDuplicatePayment({}), []);
});

test("a refund bigger than the payment is reported", () => {
  const found = warnings.ruleRefundTooLarge({ amount: 500, paidAmount: 200 });
  assert.equal(found.length, 1);
  assert.equal(found[0].code, "refund_exceeds_payment");
  assert.deepEqual(warnings.ruleRefundTooLarge({ amount: 100, paidAmount: 200 }), []);
});

test("the engine runs every rule at once", () => {
  const found = warnings.runWarningRules({
    price: 50,
    lastSalePrice: 100,
    creditLimit: 100,
    outstandingBalance: 500,
    voidCount: 4,
    stockQuantity: 0,
    quantityChange: -1,
    discountPercent: 80,
    amount: -1,
    hour: 2,
    duplicatePayment: true,
  });

  const codes = found.map((entry) => entry.code);
  for (const code of [
    "price_below_last_sale",
    "credit_limit_exceeded",
    "repeated_voids",
    "negative_stock",
    "excessive_discount",
    "impossible_amount",
    "off_hours_sale",
    "duplicate_payment",
  ]) {
    assert.ok(codes.includes(code), `the rule ${code} did not fire`);
  }
});

test("the engine narrows the rules per event", () => {
  const context = { price: 50, lastSalePrice: 100, quantityChange: -5, stockQuantity: 0 };

  const stock = warnings.evaluateWarnings("stock.moved", context);
  assert.deepEqual(stock.map((entry) => entry.code), ["negative_stock"]);

  const price = warnings.evaluateWarnings("price.changed", context);
  assert.deepEqual(price.map((entry) => entry.code), ["price_below_last_sale"]);

  const sale = warnings.evaluateWarnings("sale", context);
  assert.ok(sale.length >= 2);
});

test("every warning carries a code, a severity and a message", () => {
  const found = warnings.runWarningRules({ price: 10, lastSalePrice: 100 });
  for (const entry of found) {
    assert.equal(typeof entry.code, "string");
    assert.ok(["info", "warning", "critical"].includes(entry.severity));
    assert.equal(typeof entry.message, "string");
    assert.ok(entry.message.length > 5);
  }
});
