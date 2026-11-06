/**
 * Inventory cost-change provenance (feature 5.23) — pure unit tests.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const costChange = require("../../src/services/cost_change.service");

test("a cost is rounded to the four stored decimals", () => {
  assert.equal(costChange.roundCost(12.345678), 12.3457);
  assert.equal(costChange.roundCost("4.5"), 4.5);
  assert.equal(costChange.roundCost(undefined), 0);
  assert.equal(costChange.roundCost("not a number"), 0);
});

test("a rise reports a positive variance and an up direction", () => {
  assert.deepEqual(costChange.computeCostVariance(10, 12.5), {
    variance: 2.5,
    percent: 25,
    direction: "up",
  });
});

test("a fall reports a negative variance and a down direction", () => {
  assert.deepEqual(costChange.computeCostVariance(20, 15), {
    variance: -5,
    percent: -25,
    direction: "down",
  });
});

test("an unchanged cost is flat", () => {
  assert.deepEqual(costChange.computeCostVariance(7.5, 7.5), {
    variance: 0,
    percent: 0,
    direction: "flat",
  });
});

test("a cost that starts at zero has no meaningful percentage", () => {
  assert.equal(costChange.computeCostVariance(0, 5).percent, 100);
  assert.equal(costChange.computeCostVariance(0, 0).percent, 0);
});

test("only the known cost sources are accepted", () => {
  assert.equal(costChange.normaliseSource("purchase"), "purchase");
  assert.equal(costChange.normaliseSource(" revaluation "), "revaluation");
  assert.throws(() => costChange.normaliseSource("guesswork"), /source must be one of/);
  assert.throws(() => costChange.normaliseSource(""), /source must be one of/);
});

test("a log row is exposed with its item title", () => {
  const row = costChange.toCostChange({
    id: 4,
    inventory_item_id: 9,
    title: "Tomato",
    source: "purchase",
    old_cost: "10.0000",
    new_cost: "12.5000",
    variance: "2.5000",
    created_at: "2026-01-01T00:00:00Z",
  });
  assert.equal(row.item_title, "Tomato");
  assert.equal(row.old_cost, 10);
  assert.equal(row.new_cost, 12.5);
  assert.equal(row.variance, 2.5);
});
