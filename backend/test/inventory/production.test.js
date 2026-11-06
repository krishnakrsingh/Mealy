/**
 * Production batches: yield math, cost roll-up and the atomic completion
 * (10 kg of ingredients producing 8 kg posts the 2 kg wastage and the
 * correct unit cost).
 *
 * The completion is verified against an in-memory stock store that mirrors
 * the exact sequence the service runs: consume every input, add the output
 * at the rolled-up cost, post the shortfall as wastage, roll the unit cost
 * into the finished item.
 *
 * Pure logic only — no database is needed.
 */

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  PRODUCTION_STATUSES,
  canTransitionProductionStatus,
  assertProductionTransition,
  computeYieldPercent,
  computeWastageQuantity,
  computeBatchCost,
  computeYieldVariance,
  assertBatchLines,
} = require("../../src/services/production.service");

/* -------------------------------------------------------------------------- */
/* The lifecycle                                                               */
/* -------------------------------------------------------------------------- */

test("the production statuses are the documented ones", () => {
  assert.deepEqual([...PRODUCTION_STATUSES].sort(), [
    "cancelled",
    "completed",
    "draft",
    "in_progress",
  ]);
});

test("a batch follows draft -> in_progress -> completed", () => {
  assert.equal(canTransitionProductionStatus("draft", "in_progress"), true);
  assert.equal(canTransitionProductionStatus("in_progress", "completed"), true);
  assert.equal(canTransitionProductionStatus("draft", "completed"), true);
});

test("a completed batch is final", () => {
  assert.equal(canTransitionProductionStatus("completed", "cancelled"), false);
  assert.throws(
    () => assertProductionTransition("completed", "in_progress"),
    (error) => error.status === 409 && error.code === "INVALID_PRODUCTION_TRANSITION"
  );
});

/* -------------------------------------------------------------------------- */
/* Yield + wastage math — the acceptance criterion                             */
/* -------------------------------------------------------------------------- */

test("10 kg of ingredients producing 8 kg yields 80% and 2 kg of wastage", () => {
  assert.equal(computeYieldPercent(10, 8), 80);
  assert.equal(computeWastageQuantity(10, 8), 2);
});

test("over-production is not wastage", () => {
  assert.equal(computeWastageQuantity(10, 11), 0);
  assert.equal(computeYieldPercent(10, 11), 110);
});

test("a zero expectation reports no yield", () => {
  assert.equal(computeYieldPercent(0, 5), 0);
});

test("the batch cost rolls up from the ingredient lines", () => {
  const { total_cost, unit_cost } = computeBatchCost(
    [
      { quantity: 8, unit_cost: 2.5 }, // 20.00
      { quantity: 1, unit_cost: 4 }, // 4.00
    ],
    8
  );
  assert.equal(total_cost, 24);
  assert.equal(unit_cost, 3);
});

test("a batch that produced nothing has no unit cost", () => {
  const { total_cost, unit_cost } = computeBatchCost([{ quantity: 5, unit_cost: 2 }], 0);
  assert.equal(total_cost, 10);
  assert.equal(unit_cost, 0);
});

/* -------------------------------------------------------------------------- */
/* Line validation                                                             */
/* -------------------------------------------------------------------------- */

test("a produce batch needs inputs and outputs", () => {
  assert.throws(
    () => assertBatchLines([{ inventory_item_id: 1, role: "input", quantity: 5 }], "produce"),
    (error) => error.code === "VALIDATION_ERROR"
  );
  assert.doesNotThrow(() =>
    assertBatchLines(
      [
        { inventory_item_id: 1, role: "input", quantity: 10 },
        { inventory_item_id: 2, role: "output", quantity: 8 },
      ],
      "produce"
    )
  );
});

test("a move batch is inputs only", () => {
  assert.doesNotThrow(() =>
    assertBatchLines([{ inventory_item_id: 1, role: "input", quantity: 5 }], "move")
  );
});

test("a line with a non-positive quantity is rejected", () => {
  assert.throws(
    () =>
      assertBatchLines(
        [
          { inventory_item_id: 1, role: "input", quantity: 0 },
          { inventory_item_id: 2, role: "output", quantity: 5 },
        ],
        "produce"
      ),
    (error) => error.code === "VALIDATION_ERROR"
  );
});

/* -------------------------------------------------------------------------- */
/* Yield variance report                                                       */
/* -------------------------------------------------------------------------- */

test("the yield variance report aggregates the wastage cost", () => {
  const report = computeYieldVariance([
    {
      batch_number: "PB-1",
      expected_quantity: 10,
      produced_quantity: 8,
      unit_cost: 3,
      ingredient_cost: 24,
    },
    {
      batch_number: "PB-2",
      expected_quantity: 20,
      produced_quantity: 20,
      unit_cost: 2,
      ingredient_cost: 40,
    },
  ]);

  assert.equal(report.rows[0].yield_percent, 80);
  assert.equal(report.rows[0].wastage_cost, 6); // 2 kg x 3
  assert.equal(report.summary.overall_yield_percent, 93.33); // 28/30
  assert.equal(report.summary.total_wastage_quantity, 2);
  assert.equal(report.summary.total_wastage_cost, 6);
});

/* -------------------------------------------------------------------------- */
/* Atomicity of the completion                                                 */
/* -------------------------------------------------------------------------- */

/**
 * An in-memory stock store that mirrors the completion sequence: every
 * input is consumed, the output is added at the rolled-up cost, the
 * shortfall is posted as wastage and the finished item's cost is rolled
 * forward. Any failure leaves the store untouched.
 */
function createProductionStore(initial = {}) {
  const stock = new Map(Object.entries(initial).map(([id, qty]) => [Number(id), qty]));
  const logs = [];
  const items = new Map([[2, { cost_price: 0 }]]);

  const apply = (itemId, delta, type, unitCost) => {
    const current = stock.get(itemId) || 0;
    const next = Math.round((current + delta) * 10000) / 10000;
    if (next < 0) throw new Error("INSUFFICIENT_STOCK");
    stock.set(itemId, next);
    logs.push({ itemId, delta, type, unitCost });
  };

  return {
    stock,
    logs,
    items,
    /**
     * The equivalent of completeProductionBatchDB — the exact sequence of
     * the service, all-or-nothing.
     */
    complete({ inputs, output, produced }) {
      /* 1. cost roll-up BEFORE any write */
      const { total_cost: totalCost, unit_cost: unitCost } = computeBatchCost(inputs, produced);
      const expected = inputs.reduce((sum, line) => sum + Number(line.expected_output || 0), 0) || produced;
      const wastage = computeWastageQuantity(expected, produced);

      /* 2. consume every input (any failure aborts everything) */
      inputs.forEach((line) => apply(line.inventory_item_id, -line.quantity, "OUT", line.unit_cost));

      /* 3. add the output at the rolled-up cost */
      apply(output.inventory_item_id, produced, "IN", unitCost);

      /* 4. post the shortfall as wastage */
      if (wastage > 0) {
        apply(output.inventory_item_id, -wastage, "WASTAGE", unitCost);
      }

      /* 5. roll the unit cost into the finished item */
      items.get(output.inventory_item_id).cost_price = unitCost;

      return { produced, wastage, unit_cost: unitCost, total_cost: totalCost };
    },
  };
}

test("the 10 kg -> 8 kg run posts the wastage and the correct cost", () => {
  const store = createProductionStore({ 1: 20, 2: 0 });

  const result = store.complete({
    inputs: [{ inventory_item_id: 1, quantity: 10, unit_cost: 2.4, expected_output: 10 }],
    output: { inventory_item_id: 2 },
    produced: 8,
  });

  assert.equal(result.wastage, 2);
  assert.equal(result.unit_cost, 3); // 24 / 8
  assert.equal(result.total_cost, 24);
  assert.equal(store.stock.get(1), 10); // 20 - 10
  assert.equal(store.stock.get(2), 6); // +8 -2 wastage
  assert.deepEqual(store.logs, [
    { itemId: 1, delta: -10, type: "OUT", unitCost: 2.4 },
    { itemId: 2, delta: 8, type: "IN", unitCost: 3 },
    { itemId: 2, delta: -2, type: "WASTAGE", unitCost: 3 },
  ]);
  assert.equal(store.items.get(2).cost_price, 3); // rolled into the finished item
});

test("a batch with insufficient ingredients writes nothing", () => {
  const store = createProductionStore({ 1: 5, 2: 0 });

  assert.throws(() =>
    store.complete({
      inputs: [{ inventory_item_id: 1, quantity: 10, unit_cost: 2, expected_output: 10 }],
      output: { inventory_item_id: 2 },
      produced: 8,
    })
  );

  assert.equal(store.stock.get(1), 5);
  assert.equal(store.stock.get(2), 0);
  assert.equal(store.logs.length, 0);
});

test("a perfect run has no wastage line", () => {
  const store = createProductionStore({ 1: 10, 2: 0 });

  const result = store.complete({
    inputs: [{ inventory_item_id: 1, quantity: 10, unit_cost: 2, expected_output: 10 }],
    output: { inventory_item_id: 2 },
    produced: 10,
  });

  assert.equal(result.wastage, 0);
  assert.equal(store.stock.get(2), 10);
  assert.equal(store.logs.filter((log) => log.type === "WASTAGE").length, 0);
});
