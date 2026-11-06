/**
 * Reservation slots: capacity, overbooking and the next available slot.
 */

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const slotService = require("../../src/services/reservation_slot.service");

test("the slot times are generated from the opening hours", () => {
  const times = slotService.buildSlotTimes("12:00", "14:00", 30);

  assert.deepEqual(times, [
    "12:00:00",
    "12:30:00",
    "13:00:00",
    "13:30:00",
    "14:00:00",
  ]);
});

test("the capacity is the sum of the reservable tables", () => {
  const result = slotService.computeSlotCapacity({
    tables: [
      { seating_capacity: 4, reserved_for_walkins: 0 },
      { seating_capacity: 6, reserved_for_walkins: 0 },
    ],
  });

  assert.equal(result.capacity, 10);
  assert.equal(result.booked, 0);
  assert.equal(result.available, 10);
});

test("the tables reserved for walk-ins are not reservable", () => {
  const result = slotService.computeSlotCapacity({
    tables: [
      { seating_capacity: 4, reserved_for_walkins: 0 },
      { seating_capacity: 6, reserved_for_walkins: 1 },
    ],
  });

  assert.equal(result.capacity, 4);
});

test("the already booked seats reduce the availability", () => {
  const result = slotService.computeSlotCapacity({
    tables: [{ seating_capacity: 10, reserved_for_walkins: 0 }],
    bookedSeats: 6,
  });

  assert.equal(result.capacity, 10);
  assert.equal(result.booked, 6);
  assert.equal(result.available, 4);
});

test("a booking above the capacity is an overbooking", () => {
  assert.equal(slotService.isOverbooked({ capacity: 10, booked: 6, requestedSeats: 4 }), false);
  assert.equal(slotService.isOverbooked({ capacity: 10, booked: 6, requestedSeats: 5 }), true);
});

test("the next available slot is the first one that can take the party", () => {
  const slots = [
    { booking_date: "2026-10-22", slot_time: "19:00:00", capacity: 10, booked: 10 },
    { booking_date: "2026-10-22", slot_time: "19:30:00", capacity: 10, booked: 6 },
    { booking_date: "2026-10-23", slot_time: "19:00:00", capacity: 10, booked: 0 },
  ];

  const next = slotService.findNextAvailableSlot(slots, { partySize: 4 });

  assert.equal(next.slot_time, "19:30:00");
});

test("a blocked slot is never returned", () => {
  const slots = [
    { booking_date: "2026-10-22", slot_time: "19:00:00", capacity: 10, booked: 0, is_blocked: 1 },
  ];

  assert.equal(slotService.findNextAvailableSlot(slots, { partySize: 2 }), null);
});

test("the search starts after the given date and time", () => {
  const slots = [
    { booking_date: "2026-10-22", slot_time: "19:00:00", capacity: 10, booked: 0 },
    { booking_date: "2026-10-22", slot_time: "20:00:00", capacity: 10, booked: 0 },
  ];

  const next = slotService.findNextAvailableSlot(slots, {
    partySize: 2,
    fromDate: "2026-10-22",
    fromTime: "19:00:00",
  });

  assert.equal(next.slot_time, "20:00:00");
});
