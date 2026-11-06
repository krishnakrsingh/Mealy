/**
 * Requisitions: the two lifecycles, the approval reduction and the
 * auto-routing to the central kitchen or a vendor PO.
 *
 * Pure logic only — no database is needed.
 */

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  STOCK_REQUISITION_STATUSES,
  PURCHASE_REQUISITION_STATUSES,
  canTransitionStockRequisition,
  canTransitionPurchaseRequisition,
  assertStockRequisitionTransition,
  assertPurchaseRequisitionTransition,
  applyApprovalReduction,
  routeRequisition,
  assertRequisitionLines,
} = require("../../src/services/requisition.service");

/* -------------------------------------------------------------------------- */
/* The lifecycles                                                              */
/* -------------------------------------------------------------------------- */

test("the stock requisition statuses are the documented ones", () => {
  assert.deepEqual([...STOCK_REQUISITION_STATUSES].sort(), [
    "approved",
    "cancelled",
    "draft",
    "fulfilled",
    "in_production",
    "ordered",
    "pending",
    "rejected",
  ]);
});

test("the purchase requisition statuses are the documented ones", () => {
  assert.deepEqual([...PURCHASE_REQUISITION_STATUSES].sort(), [
    "approved",
    "cancelled",
    "converted",
    "draft",
    "rejected",
    "submitted",
  ]);
});

test("a stock requisition follows draft -> pending -> approved -> fulfilled", () => {
  assert.equal(canTransitionStockRequisition("draft", "pending"), true);
  assert.equal(canTransitionStockRequisition("pending", "approved"), true);
  assert.equal(canTransitionStockRequisition("approved", "in_production"), true);
  assert.equal(canTransitionStockRequisition("in_production", "ordered"), true);
  assert.equal(canTransitionStockRequisition("ordered", "fulfilled"), true);
  assert.equal(canTransitionStockRequisition("draft", "fulfilled"), false);
  assert.throws(
    () => assertStockRequisitionTransition("rejected", "approved"),
    (error) => error.status === 409 && error.code === "INVALID_REQUISITION_TRANSITION"
  );
});

test("a purchase requisition follows draft -> submitted -> approved -> converted", () => {
  assert.equal(canTransitionPurchaseRequisition("draft", "submitted"), true);
  assert.equal(canTransitionPurchaseRequisition("submitted", "approved"), true);
  assert.equal(canTransitionPurchaseRequisition("approved", "converted"), true);
  assert.equal(canTransitionPurchaseRequisition("submitted", "converted"), false);
  assert.throws(
    () => assertPurchaseRequisitionTransition("draft", "approved"),
    (error) => error.status === 409 && error.code === "INVALID_REQUISITION_TRANSITION"
  );
});

/* -------------------------------------------------------------------------- */
/* Approval reduction                                                          */
/* -------------------------------------------------------------------------- */

test("approving without reductions keeps every quantity", () => {
  const { lines, fully_approved, reduced_count } = applyApprovalReduction([
    { inventory_item_id: 1, quantity: 10 },
    { inventory_item_id: 2, quantity: 5 },
  ]);
  assert.equal(fully_approved, true);
  assert.equal(reduced_count, 0);
  assert.deepEqual(lines.map((line) => line.approved_quantity), [10, 5]);
});

test("approving with a reduced quantity clamps to the requested amount", () => {
  const { lines, fully_approved } = applyApprovalReduction(
    [
      { inventory_item_id: 1, quantity: 10 },
      { inventory_item_id: 2, quantity: 5 },
    ],
    { 1: 6, 2: 99 }
  );
  assert.equal(fully_approved, false);
  assert.deepEqual(lines.map((line) => line.approved_quantity), [6, 5]); // 99 clamps to 5
});

test("approving with zero rejects the line", () => {
  const { lines, fully_approved } = applyApprovalReduction(
    [{ inventory_item_id: 1, quantity: 10 }],
    { 1: 0 }
  );
  assert.equal(fully_approved, false);
  assert.equal(lines[0].approved_quantity, 0);
});

/* -------------------------------------------------------------------------- */
/* Auto-routing                                                                */
/* -------------------------------------------------------------------------- */

test("the central kitchen wins when it covers every line", () => {
  const routing = routeRequisition(
    [
      { inventory_item_id: 1, approved_quantity: 10 },
      { inventory_item_id: 2, approved_quantity: 5 },
    ],
    new Map([
      [1, 20],
      [2, 5],
    ])
  );
  assert.equal(routing.route, "central_kitchen");
  assert.equal(routing.lines_vendor.length, 0);
  assert.equal(routing.lines_central.length, 2);
});

test("a shortfall goes to the vendor PO", () => {
  const routing = routeRequisition(
    [{ inventory_item_id: 1, approved_quantity: 10 }],
    new Map([[1, 4]])
  );
  assert.equal(routing.route, "mixed");
  assert.deepEqual(routing.lines_central, [{ inventory_item_id: 1, quantity: 4 }]);
  assert.deepEqual(routing.lines_vendor, [{ inventory_item_id: 1, quantity: 6 }]);
});

test("with no central stock everything goes to the vendor", () => {
  const routing = routeRequisition([{ inventory_item_id: 1, approved_quantity: 10 }], new Map());
  assert.equal(routing.route, "vendor");
  assert.deepEqual(routing.lines_vendor, [{ inventory_item_id: 1, quantity: 10 }]);
});

test("an empty requisition routes to none", () => {
  const routing = routeRequisition([], new Map());
  assert.equal(routing.route, "none");
});

/* -------------------------------------------------------------------------- */
/* Line validation                                                             */
/* -------------------------------------------------------------------------- */

test("a requisition needs valid lines", () => {
  assert.throws(() => assertRequisitionLines([]), (error) => error.code === "VALIDATION_ERROR");
  assert.throws(
    () => assertRequisitionLines([{ inventory_item_id: 1, quantity: 0 }]),
    (error) => error.code === "VALIDATION_ERROR"
  );
  assert.doesNotThrow(() => assertRequisitionLines([{ inventory_item_id: 1, quantity: 2 }]));
});

/* -------------------------------------------------------------------------- */
/* Fulfilment bookkeeping (in-memory)                                          */
/* -------------------------------------------------------------------------- */

/**
 * An in-memory stand-in for the requisition header mirroring the SQL: an
 * approval stores the approved quantities and routes; a fulfilment links the
 * batch or the PO; the state machine is enforced.
 */
function createRequisitionStore() {
  const requisitions = new Map();
  let seq = 0;

  return {
    requisitions,
    create(lines) {
      assertRequisitionLines(lines);
      const id = ++seq;
      requisitions.set(id, {
        id,
        status: "draft",
        route: "none",
        items: lines.map((line) => ({ ...line, approved_quantity: null })),
      });
      return id;
    },
    transition(id, status, { approvals = {}, centralStock = new Map() } = {}) {
      const requisition = requisitions.get(id);
      assertStockRequisitionTransition(requisition.status, status);

      if (status === "approved") {
        const approval = applyApprovalReduction(requisition.items, approvals);
        requisition.items = approval.lines;
        const routing = routeRequisition(
          approval.lines.filter((line) => line.approved_quantity > 0),
          centralStock
        );
        requisition.route = routing.route === "none" ? "vendor" : routing.route;
        requisition.routing = routing;
      }
      requisition.status = status;
      return requisition;
    },
  };
}

test("approve -> route -> fulfil keeps the requisition consistent", () => {
  const store = createRequisitionStore();
  const id = store.create([
    { inventory_item_id: 1, quantity: 10 },
    { inventory_item_id: 2, quantity: 4 },
  ]);

  store.transition(id, "pending");
  const requisition = store.transition(
    id,
    "approved",
    {
      approvals: { 1: 8 },
      centralStock: new Map([[1, 20]]),
    }
  );

  assert.equal(requisition.status, "approved");
  assert.deepEqual(
    requisition.items.map((line) => line.approved_quantity),
    [8, 4]
  );
  assert.equal(requisition.route, "mixed"); // item 1 from the kitchen, item 2 to a vendor
  assert.deepEqual(requisition.routing.lines_central, [{ inventory_item_id: 1, quantity: 8 }]);
  assert.deepEqual(requisition.routing.lines_vendor, [{ inventory_item_id: 2, quantity: 4 }]);

  store.transition(id, "in_production");
  store.transition(id, "ordered");
  const fulfilled = store.transition(id, "fulfilled");
  assert.equal(fulfilled.status, "fulfilled");
});

test("a requisition can never skip the approval", () => {
  const store = createRequisitionStore();
  const id = store.create([{ inventory_item_id: 1, quantity: 5 }]);
  assert.throws(() => store.transition(id, "fulfilled"));
  assert.equal(store.requisitions.get(id).status, "draft");
});
