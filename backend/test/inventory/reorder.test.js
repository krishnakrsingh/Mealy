/**
 * Auto reorder suggestions and the consumption velocity.
 *
 * Pure logic only — no database is needed.
 */

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  computeReorderSuggestion,
  computeConsumptionVelocity,
} = require("../../src/services/reorder.service");

/* -------------------------------------------------------------------------- */
/* Consumption velocity                                                         */
/* -------------------------------------------------------------------------- */

test("the velocity is the average daily consumption", () => {
  // 300 units over 30 days = 10 per day
  assert.equal(
    computeConsumptionVelocity([{ quantity_change: 300 }], 30),
    10
  );
  assert.equal(
    computeConsumptionVelocity([{ quantity_change: 70 }], 30),
    2.3333
  );
});

test("the velocity of an item that was never used is zero", () => {
  assert.equal(computeConsumptionVelocity([], 30), 0);
  assert.equal(computeConsumptionVelocity([{ quantity_change: 0 }], 30), 0);
});

test("the window is never shorter than a day", () => {
  assert.equal(computeConsumptionVelocity([{ quantity_change: 10 }], 0), 10);
  assert.equal(computeConsumptionVelocity([{ quantity_change: 10 }], -5), 10);
});

/* -------------------------------------------------------------------------- */
/* Reorder suggestions                                                          */
/* -------------------------------------------------------------------------- */

test("an item above its reorder level is not reordered", () => {
  const suggestion = computeReorderSuggestion({
    quantity: 20,
    reorderLevel: 10,
    reorderQuantity: 5,
    dailyConsumption: 2,
    leadTimeDays: 3,
  });
  assert.equal(suggestion.needs_reorder, false);
  assert.equal(suggestion.suggested_quantity, 0);
  assert.equal(suggestion.reason, "above_reorder_level");
});

test("an item without a reorder level is never reordered", () => {
  const suggestion = computeReorderSuggestion({
    quantity: 0,
    reorderLevel: 0,
    reorderQuantity: 5,
  });
  assert.equal(suggestion.needs_reorder, false);
  assert.equal(suggestion.reason, "no_reorder_level");
});

test("an item below its reorder level is reordered", () => {
  const suggestion = computeReorderSuggestion({
    quantity: 4,
    reorderLevel: 10,
    reorderQuantity: 5,
    dailyConsumption: 2,
    leadTimeDays: 3,
  });
  assert.equal(suggestion.needs_reorder, true);
  assert.equal(suggestion.suggested_quantity, 6); // 2 x 3 days of cover
  assert.equal(suggestion.reason, "below_reorder_level");
});

test("an out of stock item is reported as such", () => {
  const suggestion = computeReorderSuggestion({
    quantity: 0,
    reorderLevel: 10,
    reorderQuantity: 5,
    dailyConsumption: 2,
    leadTimeDays: 3,
  });
  assert.equal(suggestion.needs_reorder, true);
  assert.equal(suggestion.reason, "out_of_stock");
});

test("the fixed reorder quantity wins when it is larger than the cover", () => {
  const suggestion = computeReorderSuggestion({
    quantity: 1,
    reorderLevel: 10,
    reorderQuantity: 25,
    dailyConsumption: 1,
    leadTimeDays: 2,
  });
  assert.equal(suggestion.suggested_quantity, 25);
});

test("the suggested quantity is rounded up to 4 decimal places", () => {
  const suggestion = computeReorderSuggestion({
    quantity: 1,
    reorderLevel: 10,
    reorderQuantity: 0,
    dailyConsumption: 1.5,
    leadTimeDays: 3,
  });
  // 1.5 x 3 = 4.5 units of cover (weights are never rounded to whole units)
  assert.equal(suggestion.suggested_quantity, 4.5);
});

test("the suggested quantity never exceeds 4 decimal places", () => {
  const suggestion = computeReorderSuggestion({
    quantity: 1,
    reorderLevel: 10,
    reorderQuantity: 0,
    dailyConsumption: 1.1111,
    leadTimeDays: 3,
  });
  // 1.1111 x 3 = 3.3333 units of cover
  assert.equal(suggestion.suggested_quantity, 3.3333);
});

test("the suggested quantity is never rounded down", () => {
  const suggestion = computeReorderSuggestion({
    quantity: 1,
    reorderLevel: 10,
    reorderQuantity: 2.5,
    dailyConsumption: 0.33333,
    leadTimeDays: 1,
  });
  // the fixed quantity (2.5) wins over the cover (0.3334)
  assert.equal(suggestion.suggested_quantity, 2.5);
});

test("an item with no consumption and no fixed quantity is not reordered", () => {
  const suggestion = computeReorderSuggestion({
    quantity: 1,
    reorderLevel: 10,
    reorderQuantity: 0,
    dailyConsumption: 0,
    leadTimeDays: 3,
  });
  assert.equal(suggestion.needs_reorder, false);
  assert.equal(suggestion.suggested_quantity, 0);
});
