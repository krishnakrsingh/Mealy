/**
 * Buffet menus & sessions: expected consumption, consumption vs covers and
 * the closing flow (stock OUT + waste + cost per cover).
 *
 * Pure logic only — no database is needed.
 */

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  BUFFET_SESSION_STATUSES,
  canTransitionBuffetSession,
  assertBuffetSessionTransition,
  computeExpectedConsumption,
  computeBuffetVariance,
} = require("../../src/services/buffet.service");

/* -------------------------------------------------------------------------- */
/* The lifecycle                                                               */
/* -------------------------------------------------------------------------- */

test("the buffet session statuses are the documented ones", () => {
  assert.deepEqual([...BUFFET_SESSION_STATUSES].sort(), ["cancelled", "closed", "open"]);
});

test("a session follows open -> closed and cannot reopen", () => {
  assert.equal(canTransitionBuffetSession("open", "closed"), true);
  assert.equal(canTransitionBuffetSession("closed", "open"), false);
  assert.equal(canTransitionBuffetSession("open", "cancelled"), true);
  assert.throws(
    () => assertBuffetSessionTransition("closed", "open"),
    (error) => error.status === 409 && error.code === "INVALID_BUFFET_TRANSITION"
  );
});

/* -------------------------------------------------------------------------- */
/* Expected consumption                                                        */
/* -------------------------------------------------------------------------- */

test("the expected consumption scales with the covers", () => {
  const expected = computeExpectedConsumption(
    [
      { inventory_item_id: 1, expected_per_cover: 0.2 },
      { inventory_item_id: 2, expected_per_cover: 0.05 },
    ],
    100
  );
  assert.deepEqual(expected, [
    { inventory_item_id: 1, expected_quantity: 20 },
    { inventory_item_id: 2, expected_quantity: 5 },
  ]);
});

test("zero covers expect zero consumption", () => {
  const expected = computeExpectedConsumption(
    [{ inventory_item_id: 1, expected_per_cover: 0.2 }],
    0
  );
  assert.equal(expected[0].expected_quantity, 0);
});

/* -------------------------------------------------------------------------- */
/* Variance vs covers                                                          */
/* -------------------------------------------------------------------------- */

test("the variance compares actual vs expected and costs the waste", () => {
  const { lines, summary } = computeBuffetVariance(
    [
      { inventory_item_id: 1, expected_quantity: 20 },
      { inventory_item_id: 2, expected_quantity: 5 },
    ],
    [
      { inventory_item_id: 1, actual_quantity: 24, unit_cost: 2 },
      { inventory_item_id: 2, actual_quantity: 4, unit_cost: 10 },
    ],
    100
  );

  assert.equal(lines[0].variance_quantity, -4); // over-consumed
  assert.equal(lines[0].waste_quantity, 4);
  assert.equal(lines[0].waste_cost, 8);
  assert.equal(lines[1].variance_quantity, 1); // under-consumed, no waste
  assert.equal(lines[1].waste_quantity, 0);

  assert.equal(summary.covers, 100);
  assert.equal(summary.total_consumption_cost, 88); // 48 + 40
  assert.equal(summary.cost_per_cover, 0.88);
  assert.equal(summary.total_waste_quantity, 4);
  assert.equal(summary.total_waste_cost, 8);
});

test("a session with no covers reports no cost per cover", () => {
  const { summary } = computeBuffetVariance(
    [{ inventory_item_id: 1, expected_quantity: 5 }],
    [{ inventory_item_id: 1, actual_quantity: 5, unit_cost: 2 }],
    0
  );
  assert.equal(summary.cost_per_cover, 0);
});

test("actual below expectation is never counted as waste", () => {
  const { lines } = computeBuffetVariance(
    [{ inventory_item_id: 1, expected_quantity: 10 }],
    [{ inventory_item_id: 1, actual_quantity: 7, unit_cost: 3 }],
    50
  );
  assert.equal(lines[0].variance_quantity, 3);
  assert.equal(lines[0].waste_quantity, 0);
  assert.equal(lines[0].waste_cost, 0);
});

/* -------------------------------------------------------------------------- */
/* Closing flow (in-memory)                                                    */
/* -------------------------------------------------------------------------- */

/**
 * An in-memory stock store that mirrors the closing sequence: the actual
 * consumption leaves stock, the over-consumption above the expectation is
 * booked as waste, all-or-nothing.
 */
function createBuffetStockStore(initial = {}) {
  const stock = new Map(Object.entries(initial).map(([id, qty]) => [Number(id), qty]));
  const logs = [];

  const apply = (itemId, delta, type) => {
    const current = stock.get(itemId) || 0;
    const next = Math.round((current + delta) * 10000) / 10000;
    if (next < 0) throw new Error("INSUFFICIENT_STOCK");
    stock.set(itemId, next);
    logs.push({ itemId, delta, type });
  };

  return {
    stock,
    logs,
    /** The equivalent of closeBuffetSessionDB. */
    close(expected, actual, covers) {
      const { lines } = computeBuffetVariance(expected, actual, covers);
      lines.forEach((line) => {
        if (line.actual_quantity > 0) {
          apply(line.inventory_item_id, -line.actual_quantity, "OUT");
        }
        if (line.waste_quantity > 0) {
          apply(line.inventory_item_id, -line.waste_quantity, "WASTAGE");
        }
      });
      return lines;
    },
  };
}

test("closing a session posts the consumption and the waste", () => {
  const store = createBuffetStockStore({ 1: 50, 2: 20 });

  store.close(
    [
      { inventory_item_id: 1, expected_quantity: 20 },
      { inventory_item_id: 2, expected_quantity: 5 },
    ],
    [
      { inventory_item_id: 1, actual_quantity: 24, unit_cost: 2 },
      { inventory_item_id: 2, actual_quantity: 4, unit_cost: 10 },
    ],
    100
  );

  assert.equal(store.stock.get(1), 22); // 50 - 24 - 4 waste
  assert.equal(store.stock.get(2), 16); // 20 - 4
  assert.deepEqual(store.logs, [
    { itemId: 1, delta: -24, type: "OUT" },
    { itemId: 1, delta: -4, type: "WASTAGE" },
    { itemId: 2, delta: -4, type: "OUT" },
  ]);
});

test("closing a session with empty stock writes nothing", () => {
  const store = createBuffetStockStore({ 1: 5 });

  assert.throws(() =>
    store.close(
      [{ inventory_item_id: 1, expected_quantity: 20 }],
      [{ inventory_item_id: 1, actual_quantity: 24, unit_cost: 2 }],
      100
    )
  );

  assert.equal(store.stock.get(1), 5);
  assert.equal(store.logs.length, 0);
});
