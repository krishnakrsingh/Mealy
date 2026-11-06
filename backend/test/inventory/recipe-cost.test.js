/**
 * Recipe costing, menu profitability, batch FEFO and the valuation.
 *
 * Pure logic only — no database is needed.
 */

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  computeRecipeCost,
  computeMargin,
  isRecipeLineIncluded,
} = require("../../src/services/recipe_cost.service");

const { sortBatchesFefo, allocateFefo } = require("../../src/services/batch.service");

const {
  computeWeightedAverageValuation,
  computeFifoValuation,
} = require("../../src/services/valuation.service");

/* -------------------------------------------------------------------------- */
/* Recipe costing                                                               */
/* -------------------------------------------------------------------------- */

test("a recipe without lines costs nothing", () => {
  const cost = computeRecipeCost([]);
  assert.equal(cost.total_cost, 0);
  assert.equal(cost.lines.length, 0);
});

test("the recipe cost is the sum of the ingredient costs", () => {
  const cost = computeRecipeCost([
    { inventory_item_id: 1, quantity: 100, unit_cost: 0.25, wastage_percent: 0 },
    { inventory_item_id: 2, quantity: 50, unit_cost: 0.5, wastage_percent: 0 },
  ]);
  assert.equal(cost.total_cost, 50);
  assert.equal(cost.lines.length, 2);
});

test("the wastage percentage increases the consumed quantity", () => {
  const cost = computeRecipeCost([
    { inventory_item_id: 1, quantity: 100, unit_cost: 0.1, wastage_percent: 10 },
  ]);
  // 100 * 1.10 = 110 units at 0.10 = 11
  assert.equal(cost.lines[0].effective_quantity, 110);
  assert.equal(cost.total_cost, 11);
});

test("the cost is exposed in minor units", () => {
  const cost = computeRecipeCost([
    { inventory_item_id: 1, quantity: 2, unit_cost: 12.5, wastage_percent: 0 },
  ]);
  assert.equal(cost.total_cost, 25);
  assert.equal(cost.total_cost_minor, 2500);
});

/* -------------------------------------------------------------------------- */
/* Variant & addon scoping                                                     */
/* -------------------------------------------------------------------------- */

test("the base recipe is always included", () => {
  assert.equal(isRecipeLineIncluded({ variant_id: 0, addon_id: 0 }, {}), true);
  assert.equal(
    isRecipeLineIncluded({ variant_id: 0, addon_id: 0 }, { variantId: 5, addonIds: [2] }),
    true
  );
});

test("a variant line is only included when the variant was sold", () => {
  const line = { variant_id: 5, addon_id: 0 };
  assert.equal(isRecipeLineIncluded(line, { variantId: 5 }), true);
  assert.equal(isRecipeLineIncluded(line, { variantId: 6 }), false);
  assert.equal(isRecipeLineIncluded(line, {}), false);
});

test("an addon line is only included when the addon was sold", () => {
  const line = { variant_id: 0, addon_id: 3 };
  assert.equal(isRecipeLineIncluded(line, { addonIds: [3] }), true);
  assert.equal(isRecipeLineIncluded(line, { addonIds: [4] }), false);
  assert.equal(isRecipeLineIncluded(line, {}), false);
});

test("a variant specific addon line needs both", () => {
  const line = { variant_id: 5, addon_id: 3 };
  assert.equal(isRecipeLineIncluded(line, { variantId: 5, addonIds: [3] }), true);
  assert.equal(isRecipeLineIncluded(line, { variantId: 5, addonIds: [4] }), false);
  assert.equal(isRecipeLineIncluded(line, { variantId: 6, addonIds: [3] }), false);
});

/* -------------------------------------------------------------------------- */
/* Margin                                                                       */
/* -------------------------------------------------------------------------- */

test("the margin is the price minus the cost", () => {
  const margin = computeMargin(100, 40);
  assert.equal(margin.margin, 60);
  assert.equal(margin.margin_percent, 60);
  assert.equal(margin.is_loss_making, false);
});

test("a loss making item is flagged", () => {
  const margin = computeMargin(100, 140);
  assert.equal(margin.margin, -40);
  assert.equal(margin.margin_percent, -40);
  assert.equal(margin.is_loss_making, true);
});

test("the markup is the margin relative to the cost", () => {
  const margin = computeMargin(150, 100);
  assert.equal(margin.markup_percent, 50);
});

test("the margin of a free item is zero, not NaN", () => {
  const margin = computeMargin(0, 25);
  assert.equal(margin.margin, -25);
  assert.equal(margin.margin_percent, 0);
});

/* -------------------------------------------------------------------------- */
/* FEFO                                                                         */
/* -------------------------------------------------------------------------- */

test("the batches are ordered by expiry date", () => {
  const sorted = sortBatchesFefo([
    { id: 1, expires_at: "2026-12-01", quantity_remaining: 5 },
    { id: 2, expires_at: "2026-01-01", quantity_remaining: 5 },
    { id: 3, expires_at: null, quantity_remaining: 5 },
  ]);
  assert.deepEqual(sorted.map((b) => b.id), [2, 1, 3]);
});

test("the earliest expiring batch is consumed first", () => {
  const { allocations, allocated, shortfall } = allocateFefo(
    [
      { id: 1, expires_at: "2026-12-01", quantity_remaining: 5, status: "active" },
      { id: 2, expires_at: "2026-01-01", quantity_remaining: 3, status: "active" },
    ],
    4
  );
  assert.equal(allocated, 4);
  assert.equal(shortfall, 0);
  assert.deepEqual(allocations, [
    { batch_id: 2, quantity: 3 },
    { batch_id: 1, quantity: 1 },
  ]);
});

test("a quantity that exceeds the stock leaves a shortfall", () => {
  const { allocated, shortfall } = allocateFefo(
    [{ id: 1, expires_at: null, quantity_remaining: 2, status: "active" }],
    5
  );
  assert.equal(allocated, 2);
  assert.equal(shortfall, 3);
});

test("quarantined and expired batches are never consumed", () => {
  const { allocated } = allocateFefo(
    [
      { id: 1, expires_at: "2026-01-01", quantity_remaining: 10, status: "quarantine" },
      { id: 2, expires_at: "2026-02-01", quantity_remaining: 10, status: "expired" },
      { id: 3, expires_at: "2026-03-01", quantity_remaining: 10, status: "active" },
    ],
    4
  );
  assert.equal(allocated, 4);
});

/* -------------------------------------------------------------------------- */
/* Valuation                                                                    */
/* -------------------------------------------------------------------------- */

test("the weighted average valuation is the sum of quantity x average cost", () => {
  const valuation = computeWeightedAverageValuation([
    { inventory_item_id: 1, quantity: 10, average_cost: 20 },
    { inventory_item_id: 2, quantity: 5, average_cost: 8 },
  ]);
  assert.equal(valuation.total_value, 240);
  assert.equal(valuation.total_quantity, 15);
});

test("the weighted average valuation of an empty stock is zero", () => {
  const valuation = computeWeightedAverageValuation([]);
  assert.equal(valuation.total_value, 0);
  assert.equal(valuation.total_quantity, 0);
});

test("the FIFO valuation uses the remaining quantity of every batch", () => {
  const valuation = computeFifoValuation([
    { id: 1, quantity_remaining: 10, unit_cost: 20, received_at: "2026-01-01" },
    { id: 2, quantity_remaining: 5, unit_cost: 30, received_at: "2026-02-01" },
  ]);
  assert.equal(valuation.total_value, 350);
  assert.equal(valuation.total_quantity, 15);
  assert.equal(valuation.layers.length, 2);
});

test("the FIFO layers are ordered by receipt date", () => {
  const valuation = computeFifoValuation([
    { id: 2, quantity_remaining: 5, unit_cost: 30, received_at: "2026-02-01" },
    { id: 1, quantity_remaining: 10, unit_cost: 20, received_at: "2026-01-01" },
  ]);
  assert.deepEqual(valuation.layers.map((l) => l.batch_id), [1, 2]);
});
