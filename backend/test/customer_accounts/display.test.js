/**
 * The customer-facing display.
 *
 * The board is shown on a screen at the counter: it must carry the token, the
 * state and the elapsed time — and NOTHING else. No price, no customer name.
 */

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const display = require("../../src/services/display.service");

const NOW = new Date("2026-10-22T19:30:00Z");

const ORDERS = [
  { token_no: 41, date: "2026-10-22T19:00:00Z", status: "in_preparation" },
  { token_no: 42, date: "2026-10-22T19:20:00Z", status: "ready" },
  { token_no: 43, date: "2026-10-22T19:25:00Z", status: "created" },
];

test("the orders are grouped by state", () => {
  const grouped = display.groupOrdersByState(ORDERS);

  assert.equal(grouped.in_preparation.length, 2);
  assert.equal(grouped.ready.length, 1);
  assert.equal(grouped.in_preparation[0].token_no, 41);
});

test("a finished order never reaches the display", () => {
  const grouped = display.groupOrdersByState([
    ...ORDERS,
    { token_no: 44, date: "2026-10-22T18:00:00Z", status: "completed" },
    { token_no: 45, date: "2026-10-22T18:00:00Z", status: "cancelled" },
  ]);

  assert.equal(grouped.in_preparation.length, 2);
  assert.equal(grouped.ready.length, 1);
});

test("the elapsed time is the minutes since the order was placed", () => {
  assert.equal(display.elapsedMinutes("2026-10-22T19:00:00Z", NOW), 30);
  assert.equal(display.elapsedMinutes("2026-10-22T19:28:00Z", NOW), 2);
  assert.equal(display.elapsedMinutes(null, NOW), 0);
});

test("the payload holds the token, the state and the elapsed time — and nothing else", () => {
  const payload = display.buildDisplayPayload({
    outlet: { id: 7, name: "Main Street" },
    brand: { name: "RestroPro Test Kitchen", logo_url: "/logo.png" },
    orders: ORDERS,
    nowServing: [{ token_no: 42, state: "called", called_at: "2026-10-22T19:21:00Z" }],
    now: NOW,
  });

  assert.equal(payload.orders.in_preparation.length, 2);
  assert.equal(payload.orders.ready.length, 1);
  assert.equal(payload.orders.ready[0].token, "42");
  assert.equal(payload.orders.ready[0].state, "ready");
  assert.equal(payload.orders.ready[0].elapsed_minutes, 10);
  assert.equal(payload.counts.in_preparation, 2);
  assert.equal(payload.counts.ready, 1);
  assert.equal(payload.now_serving.length, 1);
  assert.equal(payload.now_serving[0].token, "42");
  assert.equal(payload.clock.time, "19:30");
});

test("the payload carries no price and no customer identifier", () => {
  const payload = display.buildDisplayPayload({
    outlet: { id: 7, name: "Main Street" },
    brand: { name: "RestroPro Test Kitchen", logo_url: "/logo.png" },
    orders: [
      {
        token_no: 41,
        date: "2026-10-22T19:00:00Z",
        status: "in_preparation",
        // A raw order row carries much more than the display may show.
        customer_name: "Alice",
        customer_phone: "9876543210",
        customer_id: "9876543210",
        price: 450,
        total: 900,
        amount: 900,
        table_title: "Table 4",
        invoice_id: 55,
      },
    ],
    nowServing: [],
    now: NOW,
  });

  const serialized = JSON.stringify(payload);

  for (const forbidden of [
    "price",
    "total",
    "amount",
    "subtotal",
    "tax",
    "customer",
    "phone",
    "email",
    "invoice",
    "table",
  ]) {
    assert.equal(
      serialized.toLowerCase().includes(forbidden),
      false,
      `the display payload must not carry "${forbidden}"`
    );
  }

  // The name of the restaurant is fine — the name of a customer is not.
  assert.equal(serialized.includes("Alice"), false);
  assert.equal(serialized.includes("9876543210"), false);
  assert.equal(serialized.includes("450"), false);
  assert.equal(payload.brand.name, "RestroPro Test Kitchen");
});

test("the payload never carries the internal order id", () => {
  const payload = display.buildDisplayPayload({
    outlet: { id: 7, name: "Main Street" },
    orders: [{ id: 987, token_no: 41, date: "2026-10-22T19:00:00Z", status: "ready" }],
    now: NOW,
  });

  assert.equal(JSON.stringify(payload).includes("987"), false);
});

test("the display line only holds the token, the state and the elapsed time", () => {
  const line = display.toDisplayLine(
    {
      id: 987,
      token_no: 41,
      date: "2026-10-22T19:00:00Z",
      status: "in_preparation",
      customer_name: "Alice",
      price: 450,
    },
    NOW
  );

  assert.deepEqual(Object.keys(line).sort(), ["elapsed_minutes", "since", "state", "token"]);
  assert.equal(line.token, "41");
  assert.equal(line.elapsed_minutes, 30);
});
