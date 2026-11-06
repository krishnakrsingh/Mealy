/**
 * Kitchen reconciliation (theoretical vs actual consumption) — pure unit tests
 * of the variance engine behind the `kitchen-reconciliation` report.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const { computeReconciliationVariance } = require("../../src/services/reports.service");

/* -------------------------------------------------------------------------- */
/* Per item variance                                                          */
/* -------------------------------------------------------------------------- */

test("an exact match between theoretical and actual usage has no variance", () => {
  const { rows, summary } = computeReconciliationVariance(
    [{ inventory_item_id: 1, item: "Flour", unit: "kg", theoretical_quantity: 2 }],
    [{ inventory_item_id: 1, actual_quantity: 2, unit_cost: 50 }]
  );

  assert.equal(rows.length, 1);
  assert.equal(rows[0].variance_quantity, 0);
  assert.equal(rows[0].variance_percent, 0);
  assert.equal(rows[0].variance_cost, 0);
  assert.equal(summary.total_variance_cost, 0);
});

test("over usage produces a positive variance with its cost", () => {
  const { rows } = computeReconciliationVariance(
    [{ inventory_item_id: 7, item: "Chicken", unit: "kg", theoretical_quantity: 4 }],
    [{ inventory_item_id: 7, actual_quantity: 5, unit_cost: 200 }]
  );

  assert.equal(rows[0].variance_quantity, 1);
  assert.equal(rows[0].variance_percent, 25);
  assert.equal(rows[0].variance_cost, 200, "1 kg x 200.00");
});

test("under usage (waste never left the kitchen) produces a negative variance", () => {
  const { rows } = computeReconciliationVariance(
    [{ inventory_item_id: 7, item: "Chicken", unit: "kg", theoretical_quantity: 4 }],
    [{ inventory_item_id: 7, actual_quantity: 3, unit_cost: 200 }]
  );

  assert.equal(rows[0].variance_quantity, -1);
  assert.equal(rows[0].variance_percent, -25);
  assert.equal(rows[0].variance_cost, -200);
});

test("an item consumed without any recipe sale is still reconciled", () => {
  /* the report adds such items with a theoretical quantity of 0 */
  const { rows } = computeReconciliationVariance(
    [{ inventory_item_id: 9, item: "Cooking gas", unit: "l", theoretical_quantity: 0 }],
    [{ inventory_item_id: 9, actual_quantity: 2, unit_cost: 80 }]
  );

  assert.equal(rows[0].theoretical_quantity, 0);
  assert.equal(rows[0].actual_quantity, 2);
  assert.equal(rows[0].variance_quantity, 2);
  assert.equal(rows[0].variance_percent, null, "a percentage of 0 theoretical is meaningless");
  assert.equal(rows[0].variance_cost, 160);
});

/* -------------------------------------------------------------------------- */
/* Summary                                                                    */
/* -------------------------------------------------------------------------- */

test("the summary aggregates the theoretical, actual and cost variance", () => {
  const { summary } = computeReconciliationVariance(
    [
      { inventory_item_id: 1, item: "A", unit: "kg", theoretical_quantity: 2 },
      { inventory_item_id: 2, item: "B", unit: "kg", theoretical_quantity: 3 },
    ],
    [
      { inventory_item_id: 1, actual_quantity: 2, unit_cost: 100 },
      { inventory_item_id: 2, actual_quantity: 4.5, unit_cost: 50 },
    ]
  );

  assert.equal(summary.item_count, 2);
  assert.equal(summary.total_theoretical_quantity, 5);
  assert.equal(summary.total_actual_quantity, 6.5);
  /* 1.5 kg x 50.00 = 75.00 of over usage */
  assert.equal(summary.total_variance_cost, 75);
  assert.equal(summary.overall_variance_percent, 30);
});

test("an empty reconciliation has a zero summary", () => {
  const { rows, summary } = computeReconciliationVariance([], []);
  assert.deepEqual(rows, []);
  assert.equal(summary.item_count, 0);
  assert.equal(summary.total_variance_cost, 0);
  assert.equal(summary.overall_variance_percent, 0);
});

test("the variance engine is pure — the same input gives the same output", () => {
  const theoretical = [{ inventory_item_id: 1, item: "A", unit: "kg", theoretical_quantity: 1 }];
  const actual = [{ inventory_item_id: 1, actual_quantity: 2, unit_cost: 10 }];
  const first = computeReconciliationVariance(theoretical, actual);
  const second = computeReconciliationVariance(theoretical, actual);
  assert.deepEqual(first, second);
  assert.equal(theoretical[0].theoretical_quantity, 1, "the input is not mutated");
});
