/**
 * Table status derivation and the table lifecycle.
 */

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const tableService = require("../../src/services/table.service");

test("a table without orders is available", () => {
  assert.equal(tableService.deriveTableStatus({ orders: [] }), "available");
});

test("a table with a new order is ordering", () => {
  assert.equal(
    tableService.deriveTableStatus({ orders: [{ status: "created" }] }),
    "ordering"
  );
});

test("a fired order makes the table preparing", () => {
  assert.equal(
    tableService.deriveTableStatus({ orders: [{ status: "in_preparation" }] }),
    "preparing"
  );
});

test("a ready order makes the table ready", () => {
  assert.equal(
    tableService.deriveTableStatus({ orders: [{ status: "ready" }] }),
    "ready"
  );
});

test("a completed but unpaid order makes the table billing", () => {
  assert.equal(
    tableService.deriveTableStatus({
      orders: [{ status: "completed", payment_status: "pending" }],
    }),
    "billing"
  );
});

test("the strongest state of the open orders wins", () => {
  assert.equal(
    tableService.deriveTableStatus({
      orders: [{ status: "created" }, { status: "ready" }],
    }),
    "ready"
  );
});

test("a manual override wins over the derived status", () => {
  assert.equal(
    tableService.deriveTableStatus({
      orders: [{ status: "ready" }],
      override: "unavailable",
    }),
    "unavailable"
  );
});

test("an inactive table is unavailable whatever the orders say", () => {
  assert.equal(
    tableService.deriveTableStatus({
      orders: [{ status: "created" }],
      isActive: false,
    }),
    "unavailable"
  );
});

test("the lifecycle only allows the documented transitions", () => {
  assert.equal(tableService.canTransitionStatus("available", "ordering"), true);
  assert.equal(tableService.canTransitionStatus("ordering", "preparing"), true);
  assert.equal(tableService.canTransitionStatus("preparing", "ready"), true);
  assert.equal(tableService.canTransitionStatus("ready", "billing"), true);
  assert.equal(tableService.canTransitionStatus("billing", "cleaning"), true);
  assert.equal(tableService.canTransitionStatus("cleaning", "available"), true);

  assert.equal(tableService.canTransitionStatus("available", "billing"), false);
  assert.equal(tableService.canTransitionStatus("cleaning", "preparing"), false);
  assert.equal(tableService.canTransitionStatus("available", "unknown"), false);
});

test("a table may always keep its status", () => {
  assert.equal(tableService.canTransitionStatus("available", "available"), true);
});

test("the occupancy summary counts the tables by state", () => {
  const summary = tableService.summarizeOccupancy([
    { status: "available", seating_capacity: 4 },
    { status: "ordering", seating_capacity: 2 },
    { status: "reserved", seating_capacity: 6 },
    { status: "unavailable", seating_capacity: 2 },
  ]);

  assert.equal(summary.total, 4);
  assert.equal(summary.available, 1);
  assert.equal(summary.occupied, 1);
  assert.equal(summary.reserved, 1);
  assert.equal(summary.unavailable, 1);
  assert.equal(summary.seats, 14);
});
