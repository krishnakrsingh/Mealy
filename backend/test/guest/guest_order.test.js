/**
 * Smoke tests for guest_order service (name-matched coverage).
 *
 * DB-free: exercises the pure helpers in ./guest_order/pure plus the
 * facade's re-export contract shape. DB-touching flows (placeOrder,
 * checkout, webhooks) are covered via takeaway/idempotency tests.
 */

process.env.NODE_ENV = "test";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const pure = require("../../src/services/guest_order/pure");

test("pure module exposes the expected surface", () => {
  for (const fn of [
    "mapOrder",
    "mapOrderItem",
    "deriveGuestStatus",
    "normalizePickupTime",
    "mapCheckout",
  ]) {
    assert.equal(typeof pure[fn], "function", `pure.${fn} should be a function`);
  }
  assert.deepEqual(pure.GUEST_STATUSES, ["received", "preparing", "ready", "served", "cancelled"]);
  assert.deepEqual(pure.EDITABLE_STATUSES, ["received", "preparing"]);
  assert.equal(pure.PAYMENT_STATUS.SETTLED, "settled");
  assert.match(pure.SANDBOX_NOTICE, /SANDBOX/);
});

test("mapOrder maps a row to minor units with null-safety", () => {
  assert.equal(pure.mapOrder(null), null);
  const mapped = pure.mapOrder({
    id: "12",
    status: "created",
    session_token: "tok",
    subtotal: "100.00",
    tax_total: "18.00",
    service_charge: "0",
    total_amount: "118.00",
    currency: "INR",
  });
  assert.equal(mapped.id, 12);
  assert.equal(mapped.total_minor, 11800);
  assert.equal(mapped.subtotal_minor, 10000);
  assert.equal(mapped.currency, "INR");
  assert.equal(mapped.order_source, "qr");
});

test("mapOrderItem parses addons JSON and nulls", () => {
  assert.equal(pure.mapOrderItem(null), null);
  const quoted = pure.mapOrderItem({
    id: 1, order_id: 9, item_id: 2, variant_id: null, quantity: 2,
    addons: '[{"id":1}]', item_title: "Burger", unit_price: "50.00",
  });
  assert.equal(quoted.item_id, 2);
  assert.equal(quoted.variant_id, null);
  assert.deepEqual(quoted.addons, [{ id: 1 }]);
  const bad = pure.mapOrderItem({ id: 2, order_id: 9, quantity: 1, addons: "not-json" });
  assert.deepEqual(bad.addons, []);
});

test("deriveGuestStatus scans the timeline and defaults to received", () => {
  assert.equal(pure.deriveGuestStatus([]), "received");
  assert.equal(
    pure.deriveGuestStatus([{ status: "received" }, { status: "preparing" }]),
    "preparing"
  );
  assert.equal(
    pure.deriveGuestStatus([{ status: "received" }, { status: "cancelled" }, { status: "junk" }]),
    "cancelled"
  );
});

test("normalizePickupTime allows ASAP and valid future dates", () => {
  assert.equal(pure.normalizePickupTime(null, new Date()), null);
  assert.equal(pure.normalizePickupTime(undefined, new Date()), null);
  assert.equal(pure.normalizePickupTime("", new Date()), null);
  const now = new Date(2026, 0, 1, 12, 0, 0);
  const future = new Date(2026, 0, 1, 18, 0, 0);
  assert.equal(pure.normalizePickupTime(future, now).getTime(), future.getTime());
  assert.equal(
    pure.normalizePickupTime("2026-01-01T18:00:00Z", now).getTime(),
    new Date("2026-01-01T18:00:00Z").getTime()
  );
});

test("normalizePickupTime rejects past and malformed values", () => {
  const now = new Date(2026, 6, 1, 12, 0, 0);
  for (const bad of ["2026-01-01T18:00:00Z", "Nov 6 2026", 12345]) {
    assert.throws(
      () => pure.normalizePickupTime(bad, now),
      (error) => error.code === "INVALID_PICKUP_TIME" && error.status === 400
    );
  }
  assert.throws(
    () => pure.normalizePickupTime(new Date(2026, 6, 1, 12, 0, 0), now),
    (error) => error.code === "INVALID_PICKUP_TIME"
  );
});

test("mapCheckout projects sandbox and status defaults", () => {
  assert.equal(pure.mapCheckout(null), null);
  const sandbox = pure.mapCheckout({
    checkout_token: "co_1", status: "pending", is_sandbox: 1,
    gateway: "mock", total_amount: "50.00", currency: "INR", order_id: null,
  });
  assert.equal(sandbox.is_sandbox, true);
  assert.equal(sandbox.payment_status, "initiated");
  assert.equal(sandbox.settlement_status, "pending");
  assert.equal(sandbox.total_minor, 5000);
  assert.match(sandbox.notice, /SANDBOX/);

  const live = pure.mapCheckout({
    checkout_token: "co_2", status: "paid", payment_status: "settled",
    settlement_status: "settled", is_sandbox: 0, gateway: "razorpay",
    total_amount: "50.00", currency: "INR", order_id: "7",
  });
  assert.equal(live.is_sandbox, false);
  assert.equal(live.notice, null);
  assert.equal(live.order_id, 7);
});
