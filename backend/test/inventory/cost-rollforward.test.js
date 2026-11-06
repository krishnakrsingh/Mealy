/**
 * Weighted average cost roll-forward and the quantity helpers.
 *
 * Pure logic only — no database is needed.
 */

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  rollForwardAverageCost,
  computeStockStatus,
  roundQty,
  addQty,
  subQty,
  cmpQty,
  toScaledQty,
  fromScaledQty,
  QTY_SCALE,
} = require("../../src/services/inventory.service");

/* -------------------------------------------------------------------------- */
/* Quantity arithmetic                                                         */
/* -------------------------------------------------------------------------- */

test("quantities are kept at 4 decimal places", () => {
  assert.equal(roundQty(1.23456), 1.2346);
  assert.equal(roundQty(0.1 + 0.2), 0.3);
  assert.equal(roundQty("2.5"), 2.5);
  assert.equal(roundQty(null), 0);
  assert.equal(roundQty("abc"), 0);
});

test("the scaled representation is exact for 4 decimal places", () => {
  assert.equal(QTY_SCALE, 10000);
  assert.equal(toScaledQty(1.2345), 12345);
  assert.equal(fromScaledQty(12345), 1.2345);
  assert.equal(fromScaledQty(toScaledQty(0.07)), 0.07);
});

test("adding and subtracting quantities does not drift", () => {
  assert.equal(addQty(0.1, 0.2), 0.3);
  assert.equal(addQty(1.005, 0.005), 1.01);
  assert.equal(subQty(1, 0.0001), 0.9999);
  assert.equal(subQty(0.3, 0.1), 0.2);
});

test("quantities can be compared", () => {
  assert.equal(cmpQty(1, 1), 0);
  assert.equal(cmpQty(1, 2), -1);
  assert.equal(cmpQty(2, 1), 1);
  assert.equal(cmpQty(0.3, 0.1 + 0.2), 0);
});

/* -------------------------------------------------------------------------- */
/* Weighted average cost roll-forward                                          */
/* -------------------------------------------------------------------------- */

test("the first receipt sets the average cost", () => {
  assert.equal(rollForwardAverageCost(0, 0, 10, 25), 25);
  assert.equal(rollForwardAverageCost(0, 99, 5, 12.5), 12.5);
});

test("the average cost is weighted by the quantity", () => {
  // 10 @ 20 + 10 @ 30 = 500 over 20 units = 25
  assert.equal(rollForwardAverageCost(10, 20, 10, 30), 25);
  // 10 @ 20 + 30 @ 30 = 1100 over 40 units = 27.5
  assert.equal(rollForwardAverageCost(10, 20, 30, 30), 27.5);
});

test("a small receipt barely moves the average cost", () => {
  // 100 @ 10 + 1 @ 20 = 1020 over 101 units = 10.0990...
  assert.equal(rollForwardAverageCost(100, 10, 1, 20), 10.099);
});

test("the average cost is rounded to 4 decimal places", () => {
  // 1 @ 1 + 2 @ 2 = 5 over 3 units = 1.66666... -> 1.6667
  assert.equal(rollForwardAverageCost(1, 1, 2, 2), 1.6667);
  // 2 @ 3 + 1 @ 4 = 10 over 3 units = 3.3333...
  assert.equal(rollForwardAverageCost(2, 3, 1, 4), 3.3333);
});

test("a receipt of zero keeps the average cost", () => {
  assert.equal(rollForwardAverageCost(10, 25, 0, 99), 25);
});

test("an empty inventory has no average cost", () => {
  assert.equal(rollForwardAverageCost(0, 0, 0, 50), 0);
});

test("the roll-forward is stable over many receipts", () => {
  // Receive the same price over and over — the average must not drift.
  let quantity = 0;
  let cost = 0;
  for (let i = 0; i < 50; i += 1) {
    cost = rollForwardAverageCost(quantity, cost, 1, 42.5);
    quantity += 1;
  }
  assert.equal(cost, 42.5);
  assert.equal(quantity, 50);
});

test("the roll-forward never produces a negative cost", () => {
  assert.equal(rollForwardAverageCost(0, 0, 5, 0), 0);
});

/* -------------------------------------------------------------------------- */
/* Stock status                                                                */
/* -------------------------------------------------------------------------- */

test("the stock status follows the threshold", () => {
  assert.equal(computeStockStatus(20, 10), "in");
  assert.equal(computeStockStatus(10, 10), "low");
  assert.equal(computeStockStatus(0.5, 10), "low");
  assert.equal(computeStockStatus(0, 10), "out");
  assert.equal(computeStockStatus(0, 0), "out");
});
