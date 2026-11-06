/**
 * Waitlist queue, deliveries and gift cards (pure decision logic).
 */

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const waitlistService = require("../../src/services/waitlist.service");
const deliveryService = require("../../src/services/delivery.service");
const giftCardService = require("../../src/services/gift_card.service");
const reservationService = require("../../src/services/reservation_v2.service");

test("a new entry takes the position after the last one", () => {
  const position = waitlistService.nextPosition([
    { position: 1 },
    { position: 4 },
    { position: 2 },
  ]);

  assert.equal(position, 5);
});

test("an empty queue starts at position one", () => {
  assert.equal(waitlistService.nextPosition([]), 1);
});

test("a party that fits is served without a wait", () => {
  assert.equal(
    waitlistService.estimateWaitMinutes({ party_size: 4, available_seats: 6 }),
    0
  );
});

test("a party that does not fit waits", () => {
  const minutes = waitlistService.estimateWaitMinutes({
    party_size: 8,
    available_seats: 2,
    minutes_per_party: 20,
  });

  assert.ok(minutes > 0);
});

test("the delivery status machine follows the delivery life cycle", () => {
  assert.equal(deliveryService.canTransitionDelivery("pending", "accepted"), true);
  assert.equal(deliveryService.canTransitionDelivery("accepted", "rider_assigned"), true);
  assert.equal(deliveryService.canTransitionDelivery("rider_assigned", "on_the_way"), true);
  assert.equal(deliveryService.canTransitionDelivery("on_the_way", "delivered"), true);
});

test("a delivery cannot skip the courier", () => {
  assert.equal(deliveryService.canTransitionDelivery("pending", "on_the_way"), false);
});

test("a delivered delivery is final", () => {
  assert.equal(deliveryService.canTransitionDelivery("delivered", "cancelled"), false);
  assert.equal(deliveryService.canTransitionDelivery("cancelled", "accepted"), false);
});

test("the delivery fee of a zone is applied", () => {
  const fee = deliveryService.computeDeliveryFee({ delivery_fee: 49 }, 50000);

  assert.equal(fee.feeMinor, 4900);
  assert.equal(fee.waived, false);
});

test("the delivery fee is waived above the free delivery threshold", () => {
  const fee = deliveryService.computeDeliveryFee(
    { delivery_fee: 49, free_delivery_above: 500 },
    60000
  );

  assert.equal(fee.feeMinor, 0);
  assert.equal(fee.waived, true);
});

test("a gift card number is unique and printable", () => {
  const first = giftCardService.generateCardNumber();
  const second = giftCardService.generateCardNumber();

  assert.notEqual(first, second);
  assert.match(first, /^GC-[0-9A-F]{6}-[0-9A-F]{6}$/);
});

test("an expired card cannot be used", () => {
  const card = { status: "active", balance: 500, expires_at: "2020-01-01 00:00:00" };

  assert.equal(giftCardService.isCardExpired(card, new Date("2026-10-22T00:00:00Z")), true);
  assert.equal(giftCardService.isCardUsable(card, new Date("2026-10-22T00:00:00Z")), false);
});

test("an active card with a balance can be used", () => {
  const card = { status: "active", balance: 500, expires_at: null };

  assert.equal(giftCardService.isCardUsable(card, new Date("2026-10-22T00:00:00Z")), true);
});

test("an inactive card cannot be used", () => {
  const card = { status: "inactive", balance: 500, expires_at: null };

  assert.equal(giftCardService.isCardUsable(card, new Date("2026-10-22T00:00:00Z")), false);
});

test("a minor amount is never converted twice", () => {
  assert.equal(giftCardService.readAmountMinor({ amount_minor: 5000 }), 5000);
  assert.equal(giftCardService.readAmountMinor({ amount: 50 }), 5000);
  assert.equal(giftCardService.readAmountMinor({}), 0);
  assert.equal(deliveryService.readAmountMinor({ order_amount_minor: 2500 }), 2500);
  assert.equal(deliveryService.readAmountMinor({ order_amount: 25 }), 2500);
});

test("the reservation status machine follows the booking life cycle", () => {
  assert.equal(reservationService.canTransitionReservation("pending", "confirmed"), true);
  assert.equal(reservationService.canTransitionReservation("confirmed", "seated"), true);
  assert.equal(reservationService.canTransitionReservation("seated", "completed"), true);
  assert.equal(reservationService.canTransitionReservation("pending", "completed"), false);
});

test("a cancelled reservation is final", () => {
  assert.equal(reservationService.canTransitionReservation("cancelled", "confirmed"), false);
  assert.equal(reservationService.canTransitionReservation("no_show", "seated"), false);
});

test("the booking date and the time are normalised", () => {
  assert.equal(reservationService.normalizeDate("2026-10-22"), "2026-10-22");
  assert.equal(reservationService.normalizeTime("19:30"), "19:30:00");
  assert.equal(reservationService.normalizeTime("19:30:15"), "19:30:00");
  assert.equal(reservationService.normalizeTime(""), null);
});
