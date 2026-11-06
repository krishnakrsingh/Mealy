/**
 * Pricing for the kitchen "complete and pay" path.
 *
 * `POST /orders/complete-and-pay-order` used to take `subTotal`, `taxTotal`,
 * `serviceChargeTotal` and `total` from the request body and write them
 * straight to `invoices`. It now prices the order from `order_items` +
 * `menu_items` + `menu_item_variants` + `taxes` + `menu_item_addons`, using
 * this function. The arithmetic is pinned here so a regression is caught
 * before the register can under-bill a table again.
 *
 * The numbers must also match what `getOrdersPaymentSummary` shows the cashier
 * (same rules: exclusive tax added on top, inclusive tax split out, service
 * charge on the net subtotal).
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });

const { priceOrderLines } = require("../../src/services/orders.service");

const NO_ADDONS = new Map();

test("exclusive tax is added on top of the line price", () => {
  const totals = priceOrderLines(
    [{ quantity: 2, price: 100, tax_rate: 5, tax_type: "exclusive" }],
    NO_ADDONS,
    0
  );

  assert.deepEqual(totals, {
    subtotal: 200,
    taxTotal: 10,
    serviceChargeTotal: 0,
    total: 210,
  });
});

test("inclusive tax is split out of the line price", () => {
  const totals = priceOrderLines(
    [{ quantity: 1, price: 105, tax_rate: 5, tax_type: "inclusive" }],
    NO_ADDONS,
    0
  );

  assert.equal(totals.total, 105);
  assert.equal(totals.subtotal + totals.taxTotal, 105);
  assert.equal(totals.subtotal, 100);
  assert.equal(totals.taxTotal, 5);
});

test("a line without a tax type is billed as-is", () => {
  const totals = priceOrderLines([{ quantity: 3, price: 10 }], NO_ADDONS, 0);

  assert.deepEqual(totals, {
    subtotal: 30,
    taxTotal: 0,
    serviceChargeTotal: 0,
    total: 30,
  });
});

test("add-ons are priced per unit", () => {
  const totals = priceOrderLines(
    [{ quantity: 2, price: 100, tax_rate: 0, addons: JSON.stringify([7, 8]) }],
    new Map([
      [7, 10],
      [8, 5],
    ]),
    0
  );

  /* (100 + 10 + 5) * 2 */
  assert.equal(totals.subtotal, 230);
  assert.equal(totals.total, 230);
});

test("an unknown add-on id is ignored instead of poisoning the total", () => {
  const totals = priceOrderLines(
    [{ quantity: 1, price: 100, addons: JSON.stringify([999]) }],
    new Map([[7, 10]]),
    0
  );

  assert.equal(totals.subtotal, 100);
  assert.ok(Number.isFinite(totals.total));
});

test("a variant price wins over the base price", () => {
  const totals = priceOrderLines(
    [{ quantity: 1, price: 100, variant_price: 150 }],
    NO_ADDONS,
    0
  );

  assert.equal(totals.subtotal, 150);
});

test("the service charge is a percentage of the net subtotal", () => {
  const totals = priceOrderLines(
    [{ quantity: 1, price: 1000, tax_rate: 5, tax_type: "exclusive" }],
    NO_ADDONS,
    10
  );

  assert.equal(totals.subtotal, 1000);
  assert.equal(totals.taxTotal, 50);
  assert.equal(totals.serviceChargeTotal, 100, "10% of the net subtotal, not of the taxed total");
  assert.equal(totals.total, 1150);
});

test("an empty cart prices to zero rather than NaN", () => {
  assert.deepEqual(priceOrderLines([], NO_ADDONS, 10), {
    subtotal: 0,
    taxTotal: 0,
    serviceChargeTotal: 0,
    total: 0,
  });
});

test("amounts are rounded to the database's two decimals", () => {
  const totals = priceOrderLines(
    [{ quantity: 3, price: 33.333, tax_rate: 5, tax_type: "exclusive" }],
    NO_ADDONS,
    0
  );

  /* 33.333 * 3 = 99.999 -> 100.00; 5% = 4.99995 -> 5.00 */
  assert.equal(totals.subtotal, 100);
  assert.equal(totals.taxTotal, 5);
  assert.equal(totals.total, 105);
});

test("the settlement endpoint never reads a total from the request body", () => {
  const fs = require("fs");
  const source = fs.readFileSync(
    path.join(__dirname, "..", "..", "src", "services", "orders.service.js"),
    "utf8"
  );

  const start = source.indexOf("exports.settleKitchenOrdersDB");
  assert.notEqual(start, -1);
  const body = source.slice(start, source.indexOf("/* ==========================================================================", start));

  assert.equal(
    /\breq\.body\b/.test(body),
    false,
    "settleKitchenOrdersDB must not read the request at all"
  );
  assert.match(body, /priceOrderLines\(/, "it must price from the database rows");
  assert.match(body, /createPaymentDB\(/, "it must record a real payment");
});

/**
 * `invoices.created_by` is a username column (see 037). This endpoint used to
 * bind `req.user.user_id` there, which MySQL silently coerced to `"1"` — the
 * invoice was attributed to a staff member that does not exist, so the staff
 * reports showed nothing for the sale.
 */
test("the settlement attributes the invoice to the username", () => {
  const fs = require("fs");
  const source = fs.readFileSync(
    path.join(__dirname, "..", "..", "src", "services", "orders.service.js"),
    "utf8"
  );

  const start = source.indexOf("exports.settleKitchenOrdersDB");
  const body = source.slice(start, source.indexOf("/* ==========================================================================", start));

  const insertAt = body.indexOf("INSERT INTO invoices");
  assert.notEqual(insertAt, -1, "the settlement must create an invoice");
  const insert = body.slice(insertAt, insertAt + 900);

  assert.match(insert, /\busername\b/, "the invoice must be attributed to the username");
  assert.doesNotMatch(body, /\buserId\b/, "a numeric user id must never be written to created_by");
});
