/**
 * Offline outbox idempotency (MON-08).
 *
 * The outbox carries one `client_request_id` per sale; the server's checkout
 * replay guard returns the ORIGINAL order when the same id arrives twice, so
 * a retried or replayed sale creates exactly one order and one invoice.
 *
 * These tests pin the guard at the service level: first checkout creates the
 * order, a replay with the same id is idempotent and writes nothing new, and
 * a genuinely new id creates a second order.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });

const pool = require("../../src/db/pool");
const posService = require("../../src/services/pos.service");

const TENANT_ID = 1;
const MENU_ITEM_ID = 1;

/** Parameter-aware stub pool. */
function createPool() {
  const calls = [];
  let replayRows = [];
  let nextOrderId = 1;

  const resolve = (sql, params = []) => {
    const s = String(sql);

    if (/FROM orders WHERE[\s\S]*client_request_id[\s\S]*=\s*\?/.test(s)) {
      return replayRows;
    }
    if (/FROM menu_items WHERE/.test(s)) {
      return [
        { id: 1, price: 260, tax_id: 1, category: "Mains", parcel_charge: null },
        { id: 4, price: 380, tax_id: 1, category: "Mains", parcel_charge: null },
      ];
    }
    if (/FROM menu_item_variants WHERE/.test(s)) return [];
    if (/FROM taxes WHERE/.test(s)) {
      return [{ id: 1, rate: 5, type: "exclusive", cgst_rate: null, sgst_rate: null, igst_rate: null, cess_rate: 0 }];
    }
    if (/FROM discounts WHERE/.test(s)) return [];
    if (/FROM number_policies WHERE/.test(s)) return [];
    if (/FROM number_sequences WHERE/.test(s)) return [];
    if (/FROM invoice_sequences WHERE/.test(s)) return [];
    if (/FROM invoices WHERE id =/.test(s)) return [{ id: 9, total: "945.00" }];
    if (/INSERT\s+INTO\s+orders/i.test(s)) return { insertId: nextOrderId++ };
    if (/FROM business_cycles/.test(s) || /FROM outlets WHERE/.test(s)) return [];
    if (/FROM closing_cycles/.test(s) || /FROM closing_cycle_config/.test(s)) return [];
    return [];
  };

  const conn = {
    query: async (sql, params = []) => {
      calls.push({ sql: String(sql), params });
      return [resolve(String(sql), params), []];
    },
    execute: async (sql, params = []) => conn.query(sql, params),
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
  };

  const stub = {
    query: (sql, params) => conn.query(sql, params).then(([rows]) => rows),
    queryOne: async (sql, params) => {
      const [rows] = await conn.query(sql, params);
      return rows.length ? rows[0] : null;
    },
    withTransaction: (fn) => fn(conn),
    calls,
    setReplay(rows) { replayRows = rows; },
    resetCalls() { calls.length = 0; },
    insertCount() {
      return calls.filter((c) => /INSERT\s+INTO\s+orders/i.test(c.sql)).length;
    },
    invoiceCount() {
      return calls.filter((c) => /^\s*INSERT\s+into\s+invoices/i.test(c.sql)).length;
    },
  };
  return stub;
}

async function checkout(stub, clientRequestId) {
  const { queryOne } = pool;
  pool.setPool(stub);
  try {
    return await posService.createPosCheckoutDB(TENANT_ID, {
      cart: [
        { id: 1, quantity: 2 },
        { id: 4, quantity: 1 },
      ],
      delivery_type: "dinein",
      order_type: "dine_in",
      customer_type: "WALKIN",
      payments: [],
      client_request_id: clientRequestId,
      username: "cashier",
    });
  } finally {
    pool.setPool(null);
  }
}

test("a replayed checkout returns the original order and writes nothing new", async () => {
  const stub = createPool();

  const first = await checkout(stub, "offline-replay-1");
  assert.equal(first.idempotent, false, "first checkout must create the order");
  assert.ok(Number.isInteger(first.orderId) && first.orderId > 0);
  assert.ok(first.invoiceId, "an invoice must exist");

  /* The replay guard ran before any write: the second call with the same id
   * must return the same order without a second orders/invoices insert. */
  stub.setReplay([{ id: first.orderId, invoice_id: first.invoiceId }]);
  const second = await checkout(stub, "offline-replay-1");
  assert.equal(second.idempotent, true, "replay must be idempotent");
  assert.equal(second.orderId, first.orderId);
  assert.equal(second.invoiceId, first.invoiceId);

  const inserts = stub.insertCount();
  assert.equal(inserts, 1, "exactly one orders insert across create + replay");
  const invoices = stub.invoiceCount();
  assert.equal(invoices, 1, "exactly one invoices insert across create + replay");
});

test("a new client request id is a new sale", async () => {
  const stub = createPool();

  const first = await checkout(stub, "offline-new-1");
  const second = await checkout(stub, "offline-new-2");
  assert.notEqual(second.orderId, first.orderId, "a new id is a new order");
  assert.equal(stub.insertCount(), 2, "two orders created");
});

test("a checkout without an idempotency key is never treated as a replay", async () => {
  const stub = createPool();
  stub.setReplay([{ id: 7, invoice_id: 8 }]);

  const result = await checkout(stub, null);
  assert.equal(result.idempotent, false, "no key means no replay match, even if an order exists");
});

test("all guard statements carry the tenant id", async () => {
  const stub = createPool();
  await checkout(stub, "offline-tenant-1");

  const guard = stub.calls.find((c) => /client_request_id/.test(c.sql) && /orders/.test(c.sql));
  assert.ok(guard, "the replay guard statement exists");
  assert.ok(guard.params.includes(TENANT_ID), "the guard is scoped to the tenant");
});
