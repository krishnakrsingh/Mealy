/**
 * Bill delivery over WhatsApp (feature 15.13) — pure unit tests.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const billDelivery = require("../../src/services/bill_delivery.service");

test("a phone number is normalised to provider format", () => {
  assert.deepEqual(billDelivery.normalisePhone("  +91 98 765-43 210 "), {
    ok: true,
    phone: "+919876543210",
  });
  assert.deepEqual(billDelivery.normalisePhone("919876543210"), {
    ok: true,
    phone: "919876543210",
  });
});

test("an implausible phone number is rejected", () => {
  assert.equal(billDelivery.normalisePhone("123").ok, false);
  assert.equal(billDelivery.normalisePhone("1234567890123456789").ok, false);
  assert.equal(billDelivery.normalisePhone("").reason, "NO_DESTINATION");
});

test("an explicit override wins the destination", () => {
  const resolved = billDelivery.resolveBillPhone({ customer_phone: "9876543210" }, "+919123456789");
  assert.equal(resolved.ok, true);
  assert.equal(resolved.phone, "+919123456789");
});

test("the bill phone falls back to the invoice", () => {
  const resolved = billDelivery.resolveBillPhone({ customer_phone: "+919876543210" });
  assert.equal(resolved.phone, "+919876543210");
});

test("a bill without any phone is refused", () => {
  assert.equal(billDelivery.resolveBillPhone({}).ok, false);
  assert.equal(billDelivery.resolveBillPhone({}).reason, "NO_DESTINATION");
});

test("the bill message carries the totals and the items", () => {
  const message = billDelivery.buildBillMessage(
    {
      id: 42,
      bill_number: "INV-042",
      created_at: "2026-04-01T10:00:00Z",
      items: [
        { item_title: "Burger", quantity: 2, unit_price_minor: 12000, line_total_minor: 24000 },
        { item_title: "Cola", quantity: 1, price: "50.00" },
      ],
      sub_total_minor: 29000,
      tax_minor: 870,
      service_charge_total: "0.00",
      total_minor: 29870,
      paid_minor: 29870,
    },
    { storeName: "RestroPro Demo", currency: "INR" }
  );

  assert.match(message, /\*RestroPro Demo\*/);
  assert.match(message, /INV-042/);
  assert.match(message, /2 x Burger/);
  assert.match(message, /Cola/);
  assert.match(message, /Total/);
  assert.match(message, /2026-04-01/);
});

test("a payment link is appended when supplied", () => {
  const message = billDelivery.buildBillMessage(
    { id: 1, total_minor: 1000, items: [] },
    { paymentLink: "https://pay.example.test/i/1" }
  );
  assert.match(message, /https:\/\/pay\.example\.test\/i\/1/);
});
