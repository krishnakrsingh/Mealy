/**
 * Waiter mode — the scoping of the queries and the helpers of a check.
 */

const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

const BACKEND_ROOT = path.resolve(__dirname, "..", "..");
require("dotenv").config({ path: path.join(BACKEND_ROOT, ".env") });

const { createDbStub, installStub, uninstallStub } = require("../integration/_db-stub");

const waiter = require("../../src/services/waiter.service");

let stub;

beforeEach(() => {
  stub = createDbStub();
  installStub(stub);
});

afterEach(() => {
  uninstallStub();
});

/* -------------------------------------------------------------------------- */
/* The helpers                                                                 */
/* -------------------------------------------------------------------------- */

test("the addon ids of an order item are parsed", () => {
  assert.deepEqual(waiter.parseAddonIds("[1,2,3]"), [1, 2, 3]);
  assert.deepEqual(waiter.parseAddonIds("1,2"), []);
  assert.deepEqual(waiter.parseAddonIds(null), []);
  assert.deepEqual(waiter.parseAddonIds("{broken"), []);
});

test("a check is mapped to a stable shape", () => {
  const check = waiter.mapCheck({
    id: 3,
    token_no: 12,
    table_id: 5,
    table_title: "T-5",
    floor: "Ground",
    order_type: "dine_in",
    status: "created",
    payment_status: "pending",
    kitchen_status: "none",
    item_count: 2,
  });

  assert.equal(check.id, 3);
  assert.equal(check.table_title, "T-5");
  assert.equal(check.item_count, 2);
  assert.equal(check.payment_status, "pending");
});

/* -------------------------------------------------------------------------- */
/* The scoping of the queries                                                  */
/* -------------------------------------------------------------------------- */

test("the tables of a waiter are always tenant scoped", async () => {
  await waiter.getWaiterTablesDB(42, "ravi");

  const call = stub.lastCall;
  assert.match(call.sql, /tenant_id = \?/);
  assert.ok(call.params.includes(42), "the tenant id is bound");
  assert.ok(call.params.includes("ravi"), "the username is bound");
});

test("the checks of a waiter are always tenant scoped", async () => {
  await waiter.listMyChecksDB(42, "ravi");

  const call = stub.lastCall;
  assert.match(call.sql, /tenant_id = \?/);
  assert.ok(call.params.includes(42));
  assert.ok(call.params.includes("ravi"));
});

test("a waiter cannot see another waiter's checks", async () => {
  // The list is filtered on `created_by = ?`, so checks opened by amit are
  // never returned to ravi and vice versa.
  await waiter.listMyChecksDB(42, "ravi");
  const raviCall = stub.lastCall;
  const raviOwnerIndex = raviCall.sql.search(/o\.created_by = \?/);
  assert.notEqual(raviOwnerIndex, -1, "the owner filter is applied");
  const raviOwnerParam = raviCall.sql.slice(0, raviOwnerIndex).split("?").length - 1;
  assert.equal(raviCall.params[raviOwnerParam], "ravi");

  await waiter.listMyChecksDB(42, "amit");
  const amitCall = stub.lastCall;
  const amitOwnerIndex = amitCall.sql.search(/o\.created_by = \?/);
  assert.notEqual(amitOwnerIndex, -1);
  const amitOwnerParam = amitCall.sql.slice(0, amitOwnerIndex).split("?").length - 1;
  assert.equal(amitCall.params[amitOwnerParam], "amit", "amit only asks for amit's rows");
});

test("a table with another waiter's open check is not mine", async () => {
  // The open-check join is bound to the signed-in waiter, so a table that
  // only carries amit's check does not surface in ravi's list (unless it is
  // assigned to ravi). The assignment clause is joined with OR, the check
  // join is its own AND — the other waiter's check alone is not enough.
  await waiter.getWaiterTablesDB(42, "ravi");

  const call = stub.lastCall;
  assert.match(call.sql, /AND o\.created_by = \?/);
  const createdByParam = call.sql.slice(0, call.sql.search(/AND o\.created_by = \?/)).split("?").length - 1;
  assert.equal(call.params[createdByParam], "ravi");

  // The username is bound exactly twice: once for the check join, once for
  // the table assignment — never to another waiter.
  assert.equal(call.params.filter((p) => p === "ravi").length, 2);
  assert.ok(call.params.includes(42), "the tenant is bound");
});

test("the payment requests of the counter are always tenant scoped", async () => {
  await waiter.listPaymentRequestsDB(42);

  const call = stub.lastCall;
  assert.match(call.sql, /tenant_id = \?/);
  assert.ok(call.params.includes(42));
});

test("the check of a waiter is opened with the waiter as the owner", async () => {
  stub.setRules([
    {
      match: /SELECT id, table_title, status FROM store_tables/,
      rows: [{ id: 5, table_title: "T-5", status: "available" }],
    },
    { match: /SELECT id FROM orders/, rows: [] },
    { match: /INSERT INTO orders/, rows: { insertId: 77 } },
    {
      match: /FROM orders o/,
      rows: [
        {
          id: 77,
          token_no: 5,
          table_id: 5,
          table_title: "T-5",
          floor: "Ground",
          section: null,
          order_type: "dine_in",
          status: "created",
          payment_status: "pending",
          kitchen_status: "none",
          notes: null,
          created_at: new Date(),
          created_by: "ravi",
          item_count: 0,
        },
      ],
    },
    { match: /FROM order_items/, rows: [] },
  ]);

  const created = await waiter.openCheckDB(42, "ravi", { table_id: 5 });

  const insert = stub.callsMatching("INSERT INTO orders")[0];
  assert.ok(insert, "the order row was inserted");
  assert.ok(insert.params.includes("waiter"), "the source is the waiter");
  assert.ok(insert.params.includes("ravi"), "the waiter owns the check");
  assert.ok(insert.params.includes(42), "the tenant is bound");

  assert.equal(created.id, 77);
});

test("a table that already carries an open check cannot be opened twice", async () => {
  stub.setRules([
    {
      match: /SELECT id, table_title, status FROM store_tables/,
      rows: [{ id: 5, table_title: "T-5", status: "ordering" }],
    },
    { match: /SELECT id FROM orders/, rows: [{ id: 99 }] },
  ]);

  await assert.rejects(
    () => waiter.openCheckDB(42, "ravi", { table_id: 5 }),
    (error) => error.code === "CHECK_ALREADY_OPEN"
  );
});
