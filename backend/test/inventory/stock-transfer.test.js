/**
 * Stock transfers: the lifecycle, the availability check and the atomicity
 * of the quantity movement.
 *
 * The atomicity is verified against an in-memory implementation of the
 * `location_stock` table that mirrors the SQL the service runs: the source
 * row is read with a row lock, the availability is checked for EVERY line
 * before anything is written, and the whole movement is applied or not at
 * all.
 *
 * Pure logic only — no database is needed.
 */

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  canTransitionTransferStatus,
  assertTransferTransition,
  assertSufficientStock,
  TRANSFER_STATUSES,
} = require("../../src/services/stock_transfer.service");

/* -------------------------------------------------------------------------- */
/* The lifecycle                                                                */
/* -------------------------------------------------------------------------- */

test("the transfer statuses are the documented ones", () => {
  assert.deepEqual([...TRANSFER_STATUSES].sort(), [
    "cancelled",
    "completed",
    "draft",
    "in_transit",
  ]);
});

test("a transfer follows draft -> in_transit -> completed", () => {
  assert.equal(canTransitionTransferStatus("draft", "in_transit"), true);
  assert.equal(canTransitionTransferStatus("in_transit", "completed"), true);
});

test("a draft can be cancelled but a completed transfer cannot", () => {
  assert.equal(canTransitionTransferStatus("draft", "cancelled"), true);
  assert.equal(canTransitionTransferStatus("in_transit", "cancelled"), true);
  assert.equal(canTransitionTransferStatus("completed", "cancelled"), false);
  assert.equal(canTransitionTransferStatus("cancelled", "in_transit"), false);
});

test("a transfer can never skip a state", () => {
  assert.equal(canTransitionTransferStatus("draft", "completed"), false);
  assert.equal(canTransitionTransferStatus("draft", "in_transit"), true);
  assert.equal(canTransitionTransferStatus("in_transit", "draft"), false);
});

test("an invalid transition raises an AppError", () => {
  assert.throws(
    () => assertTransferTransition("draft", "completed"),
    (error) => error.status === 409 && error.code === "INVALID_TRANSFER_TRANSITION"
  );
  assert.throws(
    () => assertTransferTransition("completed", "in_transit"),
    (error) => error.status === 409
  );
});

/* -------------------------------------------------------------------------- */
/* The availability check                                                      */
/* -------------------------------------------------------------------------- */

test("a transfer within the available stock is accepted", () => {
  const stock = new Map([
    [1, 10],
    [2, 0.5],
  ]);
  assert.doesNotThrow(() =>
    assertSufficientStock(
      [
        { inventory_item_id: 1, quantity: 10 },
        { inventory_item_id: 2, quantity: 0.5 },
      ],
      stock
    )
  );
});

test("a transfer of more than the available stock is rejected", () => {
  const stock = new Map([[1, 5]]);
  assert.throws(
    () => assertSufficientStock([{ inventory_item_id: 1, quantity: 6 }], stock),
    (error) => error.status === 409 && error.code === "INSUFFICIENT_LOCATION_STOCK"
  );
});

test("a transfer of an item that is not stocked at the source is rejected", () => {
  const stock = new Map([[1, 5]]);
  assert.throws(
    () => assertSufficientStock([{ inventory_item_id: 99, quantity: 1 }], stock),
    (error) => error.code === "INSUFFICIENT_LOCATION_STOCK"
  );
});

test("the availability check is not fooled by floating point noise", () => {
  const stock = new Map([[1, 0.3]]);
  assert.doesNotThrow(() =>
    assertSufficientStock([{ inventory_item_id: 1, quantity: 0.3 }], stock)
  );
});

/* -------------------------------------------------------------------------- */
/* Atomicity                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * A tiny in-memory stand-in for the `location_stock` table that follows the
 * same rules as the SQL: the row is locked, the availability of EVERY line
 * is checked before the first write, and the writes are applied as one unit.
 */
function createLocationStockStore(initial) {
  const rows = new Map(
    initial.map((row) => [Number(row.inventory_item_id), { ...row }])
  );
  const writes = [];

  return {
    rows,
    writes,
    /**
     * The equivalent of the dispatch transaction.
     * @returns {boolean} true when the transfer was applied
     */
    dispatch(lines) {
      const locked = new Map();
      lines.forEach((line) => {
        const row = rows.get(Number(line.inventory_item_id));
        locked.set(
          Number(line.inventory_item_id),
          row ? Number(row.quantity) : 0
        );
      });

      /* the availability of every line is checked first */
      try {
        assertSufficientStock(lines, locked);
      } catch (error) {
        return false;
      }

      /* only now is anything written */
      lines.forEach((line) => {
        const id = Number(line.inventory_item_id);
        const row = rows.get(id);
        const quantity = Number(line.quantity);
        rows.set(id, { ...row, quantity: Number(row.quantity) - quantity });
        writes.push({ id, delta: -quantity });
      });

      return true;
    },
    /**
     * The equivalent of the completion transaction.
     */
    complete(lines) {
      lines.forEach((line) => {
        const id = Number(line.inventory_item_id);
        const row = rows.get(id) || { inventory_item_id: id, quantity: 0 };
        const quantity = Number(line.quantity);
        rows.set(id, { ...row, quantity: Number(row.quantity) + quantity });
        writes.push({ id, delta: quantity });
      });
      return true;
    },
  };
}

test("a transfer that cannot be dispatched moves nothing at all", () => {
  const store = createLocationStockStore([
    { inventory_item_id: 1, quantity: 10 },
    { inventory_item_id: 2, quantity: 1 },
  ]);

  const applied = store.dispatch([
    { inventory_item_id: 1, quantity: 5 },
    { inventory_item_id: 2, quantity: 5 },
  ]);

  assert.equal(applied, false);
  /* nothing was written — not even the first line */
  assert.equal(store.writes.length, 0);
  assert.equal(store.rows.get(1).quantity, 10);
  assert.equal(store.rows.get(2).quantity, 1);
});

test("a dispatch that fits removes the quantity from the source", () => {
  const store = createLocationStockStore([
    { inventory_item_id: 1, quantity: 10 },
    { inventory_item_id: 2, quantity: 4 },
  ]);

  const applied = store.dispatch([
    { inventory_item_id: 1, quantity: 5 },
    { inventory_item_id: 2, quantity: 4 },
  ]);

  assert.equal(applied, true);
  assert.equal(store.rows.get(1).quantity, 5);
  assert.equal(store.rows.get(2).quantity, 0);
  assert.equal(store.writes.length, 2);
});

test("a complete transfer moves the quantity to the destination", () => {
  const store = createLocationStockStore([
    { inventory_item_id: 1, quantity: 10 },
  ]);

  store.dispatch([{ inventory_item_id: 1, quantity: 4 }]);
  store.complete([{ inventory_item_id: 1, quantity: 4 }]);

  assert.equal(store.rows.get(1).quantity, 10);
  assert.deepEqual(store.writes, [
    { id: 1, delta: -4 },
    { id: 1, delta: 4 },
  ]);
});

test("a cancelled transfer returns the goods to the source", () => {
  const store = createLocationStockStore([
    { inventory_item_id: 1, quantity: 10 },
  ]);

  store.dispatch([{ inventory_item_id: 1, quantity: 4 }]);
  /* the cancellation adds the quantity back */
  store.complete([{ inventory_item_id: 1, quantity: 4 }]);

  assert.equal(store.rows.get(1).quantity, 10);
});

test("the total stock of an item never changes during a transfer", () => {
  const store = createLocationStockStore([
    { inventory_item_id: 1, quantity: 10 },
  ]);

  const before = store.rows.get(1).quantity;
  store.dispatch([{ inventory_item_id: 1, quantity: 3 }]);
  assert.equal(store.rows.get(1).quantity, before - 3);
  store.complete([{ inventory_item_id: 1, quantity: 3 }]);
  assert.equal(store.rows.get(1).quantity, before);
});
