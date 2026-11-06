/**
 * Central kitchen / franchise distribution: dispatch validation, receive by
 * barcode and the atomic stock movement from the central kitchen to the
 * branch.
 *
 * The dispatch -> receive flow is verified against an in-memory stock store
 * that mirrors the SQL: the whole dispatch removes stock in one unit (every
 * destination or none) and the receive adds it to the branch in one unit.
 *
 * Pure logic only — no database is needed.
 */

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  CK_BATCH_STATUSES,
  canTransitionCkBatch,
  assertCkBatchTransition,
  assertCkTransferTransition,
  assertDispatchDestinations,
  matchReceiveScan,
} = require("../../src/services/central_kitchen.service");

/* -------------------------------------------------------------------------- */
/* The lifecycle                                                               */
/* -------------------------------------------------------------------------- */

test("the central kitchen batch statuses are the documented ones", () => {
  assert.deepEqual([...CK_BATCH_STATUSES].sort(), [
    "cancelled",
    "completed",
    "dispatched",
    "draft",
    "in_production",
    "ready",
  ]);
});

test("a batch follows draft -> ready -> dispatched -> completed", () => {
  assert.equal(canTransitionCkBatch("draft", "ready"), true);
  assert.equal(canTransitionCkBatch("ready", "dispatched"), true);
  assert.equal(canTransitionCkBatch("dispatched", "completed"), true);
  assert.equal(canTransitionCkBatch("dispatched", "ready"), false);
  assert.throws(
    () => assertCkBatchTransition("completed", "dispatched"),
    (error) => error.status === 409 && error.code === "INVALID_CK_TRANSITION"
  );
});

test("a central transfer follows pending -> dispatched -> received", () => {
  assert.doesNotThrow(() => assertCkTransferTransition("pending", "dispatched"));
  assert.doesNotThrow(() => assertCkTransferTransition("dispatched", "received"));
  assert.throws(
    () => assertCkTransferTransition("received", "dispatched"),
    (error) => error.code === "INVALID_CK_TRANSFER_TRANSITION"
  );
});

/* -------------------------------------------------------------------------- */
/* Dispatch validation                                                         */
/* -------------------------------------------------------------------------- */

test("a dispatch needs at least one destination", () => {
  assert.throws(
    () => assertDispatchDestinations([], [{ inventory_item_id: 1, quantity: 5 }]),
    (error) => error.code === "VALIDATION_ERROR"
  );
});

test("a dispatch cannot exceed what the batch produced", () => {
  assert.throws(
    () =>
      assertDispatchDestinations(
        [{ outlet_id: 1, items: [{ inventory_item_id: 1, quantity: 12 }] }],
        [{ inventory_item_id: 1, quantity: 10 }]
      ),
    (error) => error.status === 409 && error.code === "CK_DISPATCH_EXCEEDS_BATCH"
  );
});

test("dispatching across two outlets up to the batch quantity is accepted", () => {
  assert.doesNotThrow(() =>
    assertDispatchDestinations(
      [
        { outlet_id: 1, items: [{ inventory_item_id: 1, quantity: 6 }] },
        { outlet_id: 2, items: [{ inventory_item_id: 1, quantity: 4 }] },
      ],
      [{ inventory_item_id: 1, quantity: 10 }]
    )
  );
});

test("an item that is not part of the batch is rejected", () => {
  assert.throws(
    () =>
      assertDispatchDestinations(
        [{ outlet_id: 1, items: [{ inventory_item_id: 99, quantity: 1 }] }],
        [{ inventory_item_id: 1, quantity: 10 }]
      ),
    (error) => error.code === "VALIDATION_ERROR"
  );
});

/* -------------------------------------------------------------------------- */
/* Receive-by-barcode matching                                                 */
/* -------------------------------------------------------------------------- */

const DISPATCHED = [
  { inventory_item_id: 1, barcode: "CK-0001", quantity: 6, received_quantity: 0 },
  { inventory_item_id: 2, barcode: "CK-0002", quantity: 4, received_quantity: 0 },
];

test("a scan matches by barcode", () => {
  const { lines, unknown } = matchReceiveScan(DISPATCHED, [{ barcode: "ck-0001", quantity: 6 }]);
  assert.deepEqual(lines, [{ inventory_item_id: 1, barcode: "CK-0001", quantity: 6 }]);
  assert.deepEqual(unknown, []);
});

test("an unknown barcode is rejected", () => {
  assert.throws(
    () => matchReceiveScan(DISPATCHED, [{ barcode: "NOPE", quantity: 1 }]),
    (error) => error.status === 400 && error.code === "CK_UNKNOWN_BARCODE"
  );
});

test("over-receipt is rejected even when the barcode matches", () => {
  assert.throws(
    () => matchReceiveScan(DISPATCHED, [{ barcode: "CK-0001", quantity: 7 }]),
    (error) => error.status === 409 && error.code === "CK_OVER_RECEIPT"
  );
});

test("a partial receipt leaves the rest receivable", () => {
  const partial = [{ inventory_item_id: 1, barcode: "CK-0001", quantity: 6, received_quantity: 4 }];
  const { lines } = matchReceiveScan(partial, [{ barcode: "CK-0001", quantity: 2 }]);
  assert.equal(lines[0].quantity, 2);

  assert.throws(
    () => matchReceiveScan(partial, [{ barcode: "CK-0001", quantity: 3 }]),
    (error) => error.code === "CK_OVER_RECEIPT"
  );
});

test("a scan may match by item id when no barcode is used", () => {
  const { lines } = matchReceiveScan(DISPATCHED, [{ inventory_item_id: 2, quantity: 4 }]);
  assert.deepEqual(lines, [{ inventory_item_id: 2, barcode: "CK-0002", quantity: 4 }]);
});

/* -------------------------------------------------------------------------- */
/* Atomicity: dispatch -> receive moves the stock                              */
/* -------------------------------------------------------------------------- */

/**
 * An in-memory stock store that mirrors dispatch + receive: the whole
 * dispatch removes the quantity from the central kitchen in ONE unit (every
 * destination or none); the receive adds it to the branch in ONE unit.
 */
function createCentralKitchenStore(initial = {}) {
  const stock = new Map(Object.entries(initial).map(([id, qty]) => [Number(id), qty]));
  const branchStock = new Map();
  const batches = [];
  const logs = [];

  const apply = (target, itemId, delta) => {
    const map = target === "branch" ? branchStock : stock;
    const current = map.get(itemId) || 0;
    const next = Math.round((current + delta) * 10000) / 10000;
    if (next < 0) throw new Error("INSUFFICIENT_STOCK");
    map.set(itemId, next);
    logs.push({ target, itemId, delta });
  };

  return {
    stock,
    branchStock,
    batches,
    logs,
    /**
     * The equivalent of dispatchCentralBatchDB — all destinations or none.
     */
    dispatch(batchItems, destinations) {
      /* validate FIRST: nothing is written when a destination is invalid */
      assertDispatchDestinations(destinations, batchItems);

      /* reserve the exact movement list */
      const movements = [];
      destinations.forEach((destination) => {
        (destination.items || []).forEach((line) => {
          movements.push({ itemId: Number(line.inventory_item_id), qty: Number(line.quantity) });
        });
      });

      /* then write — any failure rolls everything back via the caller */
      movements.forEach(({ itemId, qty }) => apply("central", itemId, -qty));
      batches.push({ destinations, movements });
      return movements.length;
    },
    /**
     * The equivalent of receiveCentralDispatchDB — the scanned quantity
     * enters the branch atomically.
     */
    receive(dispatchLines, scans) {
      const { lines } = matchReceiveScan(dispatchLines, scans);
      lines.forEach((line) => apply("branch", line.inventory_item_id, line.quantity));
      return lines;
    },
  };
}

test("a dispatch to two outlets moves the stock atomically", () => {
  const store = createCentralKitchenStore({ 1: 10 });

  const written = store.dispatch(
    [{ inventory_item_id: 1, quantity: 10 }],
    [
      { outlet_id: 1, items: [{ inventory_item_id: 1, quantity: 6 }] },
      { outlet_id: 2, items: [{ inventory_item_id: 1, quantity: 4 }] },
    ]
  );

  assert.equal(written, 2);
  assert.equal(store.stock.get(1), 0); // 10 - 6 - 4
  assert.equal(store.batches.length, 1);
});

test("a dispatch that exceeds the batch writes nothing", () => {
  const store = createCentralKitchenStore({ 1: 10 });

  assert.throws(() =>
    store.dispatch(
      [{ inventory_item_id: 1, quantity: 10 }],
      [
        { outlet_id: 1, items: [{ inventory_item_id: 1, quantity: 6 }] },
        { outlet_id: 2, items: [{ inventory_item_id: 1, quantity: 6 }] },
      ]
    )
  );

  assert.equal(store.stock.get(1), 10);
  assert.equal(store.batches.length, 0);
  assert.equal(store.logs.length, 0);
});

test("dispatch -> receive-by-barcode completes the stock movement", () => {
  const store = createCentralKitchenStore({ 1: 10 });

  store.dispatch(
    [{ inventory_item_id: 1, quantity: 6, barcode: "CK-0001" }],
    [{ outlet_id: 1, items: [{ inventory_item_id: 1, quantity: 6 }] }]
  );

  const received = store.receive(
    [{ inventory_item_id: 1, barcode: "CK-0001", quantity: 6, received_quantity: 0 }],
    [{ barcode: "CK-0001", quantity: 6 }]
  );

  assert.equal(received.length, 1);
  assert.equal(store.branchStock.get(1), 6);
  assert.equal(store.stock.get(1), 4);
});

test("a bad scan at the branch moves nothing", () => {
  const store = createCentralKitchenStore({ 1: 10 });

  store.dispatch(
    [{ inventory_item_id: 1, quantity: 6, barcode: "CK-0001" }],
    [{ outlet_id: 1, items: [{ inventory_item_id: 1, quantity: 6 }] }]
  );

  assert.throws(() =>
    store.receive(
      [{ inventory_item_id: 1, barcode: "CK-0001", quantity: 6, received_quantity: 0 }],
      [{ barcode: "WRONG", quantity: 6 }]
    )
  );

  assert.equal(store.branchStock.get(1) || 0, 0);
  assert.equal(store.stock.get(1), 4); // the dispatch stood
});
