/**
 * ARC-06: golden tests for the money path.
 *
 * Table-driven checkout tests through `createPosCheckoutDB` with a
 * parameter-aware stub pool. Every case asserts that the bill the customer
 * pays is the bill the server computed: client totals are never trusted,
 * payment_status is derived from captured payments, and an order is
 * completed only when settled in full.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });

const pool = require("../../src/db/pool");
const posService = require("../../src/services/pos.service");

const TENANT_ID = 42;
const INVOICE_ID = 9001;
const ORDER_ID = 1001;
const TOTAL_MAJOR = 105; // 100.00 subtotal + 5.00 exclusive tax

function createPool({ taxType = "exclusive", paidByOrder = {} } = {}) {
  const calls = [];
  let replayRows = [];
  const paid = Object.assign({}, paidByOrder);

  const resolve = (sql, params = []) => {
    const s = String(sql);
    const p = params || [];

    if (/FROM\s+orders\s+WHERE[\s\S]*client_request_id\s*=\s*\?/i.test(s)) {
      return replayRows;
    }
    if (/FROM\s+menu_items\b/i.test(s)) {
      return [
        { id: 1, price: 100, tax_id: 1, category: "Mains", parcel_charge: null },
      ];
    }
    if (/FROM\s+menu_item_variants\s+WHERE/i.test(s)) return [];
    if (/FROM\s+taxes\s+WHERE/i.test(s)) {
      return [{ id: 1, rate: 5, type: taxType, cgst_rate: null, sgst_rate: null, igst_rate: null, cess_rate: 0 }];
    }
    if (/FROM\s+discounts\s+WHERE/i.test(s)) return [];
    if (/FROM\s+discount_targets\s+WHERE/i.test(s)) return [];
    if (/FROM\s+discount_conditions\s+WHERE/i.test(s)) return [];
    if (/FROM\s+store_details\s+where/i.test(s)) return [{ service_charge: 0 }];
    if (/FROM\s+invoice_sequences\s+WHERE/i.test(s)) return [];
    if (/SELECT\s+COALESCE\(MAX\(id\)/i.test(s)) return [];
    if (/FROM\s+number_policies\s+WHERE/i.test(s)) return [];
    if (/FROM\s+number_sequences\s+WHERE/i.test(s)) return [];
    if (/FROM\s+invoices\s+WHERE\s+id\s*=\s*\?/i.test(s)) {
      return [{ id: INVOICE_ID, total: TOTAL_MAJOR, status: "open", paid_amount: 0 }];
    }
    if (/FROM\s+payment_methods\s+WHERE\s+legacy_payment_type_id/i.test(s)) return [];
    if (/FROM\s+payment_methods\s+WHERE\s+id\s*=\s*\?/i.test(s)) {
      return [{ id: 1, title: "Cash", code: "cash", method_type: "cash", gateway: null, is_active: 1, allow_partial: 1, legacy_payment_type_id: null, icon: null }];
    }
    if (/FROM\s+payment_methods\s+WHERE\s+tenant_id\s*=\s*\?/i.test(s)) {
      return [{ id: 1, title: "Cash", code: "cash", method_type: "cash", gateway: null, is_active: 1, allow_partial: 1, legacy_payment_type_id: null, icon: null }];
    }
    if (/FROM\s+cash_sessions/i.test(s)) return [];
    if (/FROM\s+payments\s+p\s+JOIN\s+orders\s+o/i.test(s)) {
      /* order-level and invoice-level payments in one sum (MON-03) */
      return [{ paid: paid[p[0]] || 0 }];
    }
    if (/FROM\s+payments\s+WHERE\s+order_id\s*=\s*\?/i.test(s)) {
      return [{ paid: paid[p[0]] || 0 }];
    }
    if (/FROM\s+payments\s+WHERE\s+invoice_id\s*=\s*\?/i.test(s)) {
      return [{ paid: paid[p[1]] || 0 }];
    }
    if (/SELECT\s+i\.total\s+FROM\s+orders\s+o\s+LEFT\s+JOIN/i.test(s)) {
      return [{ total: TOTAL_MAJOR }];
    }
    if (/^\s*INSERT\s+INTO\s+orders/i.test(s)) return { insertId: ORDER_ID };
    if (/^\s*INSERT\s+INTO\s+invoices/i.test(s)) return {};
    if (/^\s*INSERT\s+INTO\s+invoice_sequences/i.test(s)) return {};
    if (/^\s*INSERT\s+INTO\s+number_sequences/i.test(s)) return {};
    if (/^\s*INSERT\s+INTO\s+token_sequences/i.test(s)) return {};
    if (/^\s*INSERT\s+INTO\s+order_items/i.test(s)) return {};
    if (/^\s*INSERT\s+INTO\s+order_events/i.test(s)) return {};
    if (/^\s*INSERT\s+INTO\s+payments/i.test(s)) {
      const amount = Number(p[6]) || 0;
      if (amount > 0) paid[p[2]] = (paid[p[2]] || 0) + amount;
      return { insertId: 1 };
    }
    if (/FROM\s+payments\s+WHERE\s+id\s*=\s*\?/i.test(s)) {
      return [{ id: 1, tenant_id: TENANT_ID, invoice_id: INVOICE_ID, order_id: ORDER_ID, amount: 100, status: "captured" }];
    }
    if (/^\s*UPDATE\s+invoices\s+SET\s+paid_amount/i.test(s)) return {};
    if (/^\s*UPDATE\s+orders\s+SET\s+payment_status/i.test(s)) return {};
    if (/^\s*UPDATE\s+orders\s+SET\s+status\s*=\s*'completed'/i.test(s)) return {};
    if (/^\s*UPDATE\s+orders\s+SET\s+invoice_id/i.test(s)) return {};
    if (/^\s*UPDATE\s+orders\s+SET\s+discount_total/i.test(s)) return {};
    if (/FROM\s+menu_item_recipes/i.test(s)) return [];
    if (/FROM\s+inventory_items/i.test(s)) return [];
    if (/FROM\s+closing_cycle_config/i.test(s)) return [];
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
    insertCount() {
      return calls.filter((c) => /^\s*INSERT\s+INTO\s+orders/i.test(c.sql)).length;
    },
    invoiceCount() {
      return calls.filter((c) => /^\s*INSERT\s+INTO\s+invoices/i.test(c.sql)).length;
    },
    completedCount() {
      return calls.filter((c) => /^\s*UPDATE\s+orders\s+SET\s+status\s*=\s*'completed'/i.test(c.sql)).length;
    },
    paymentCount() {
      return calls.filter((c) => /^\s*INSERT\s+INTO\s+payments/i.test(c.sql)).length;
    },
    setPaid(orderId, amount) {
      paid[orderId] = (paid[orderId] || 0) + amount;
    },
  };
  return stub;
}

async function checkout(stub, payload = {}) {
  const defaultPayload = {
    cart: [{ id: 1, quantity: 1 }],
    delivery_type: "dinein",
    order_type: "dine_in",
    customer_type: "WALKIN",
    customer_id: null,
    table_id: null,
    payments: [],
    client_request_id: `golden-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    username: "cashier",
  };
  pool.setPool(stub);
  try {
    return await posService.createPosCheckoutDB(TENANT_ID, { ...defaultPayload, ...payload });
  } finally {
    pool.setPool(null);
  }
}

test("exclusive tax is computed server-side; a client total is ignored", async () => {
  const stub = createPool({ taxType: "exclusive" });
  const result = await checkout(stub, { total: 1, payableTotal: 1 });

  assert.equal(result.idempotent, false);
  assert.equal(result.totals.sub_total_minor, 10000);
  assert.equal(result.totals.tax_minor, 500);
  assert.equal(result.totals.total_minor, 10500);
  assert.equal(result.payments.length, 0);
  assert.equal(stub.insertCount(), 1, "exactly one order insert");
  assert.equal(stub.invoiceCount(), 1, "exactly one invoice insert");
});

test("tax is computed server-side from the menu rate", async () => {
  const stub = createPool({ taxType: "inclusive" });
  const result = await checkout(stub, {
    cart: [{ id: 1, quantity: 1 }],
    gst: { inclusive: true },
  });

  assert.equal(result.totals.sub_total_minor, 10000);
  assert.equal(result.totals.tax_minor, 476);
  assert.equal(result.totals.total_minor, 10476);
  assert.equal(result.payments.length, 0);
  assert.equal(stub.insertCount(), 1);
  assert.equal(stub.invoiceCount(), 1);
});

test("a full split payment settles order and invoice together", async () => {
  const stub = createPool({ taxType: "exclusive" });
  const result = await checkout(stub, {
    payments: [
      { payment_method_id: 1, amount_minor: 4000 },
      { payment_method_id: 1, amount_minor: 6500 },
    ],
  });

  assert.equal(result.totals.total_minor, 10500);
  assert.equal(stub.paymentCount(), 2);
  assert.equal(stub.completedCount(), 1, "order completed only when settled in full");
  assert.equal(stub.insertCount(), 1);
  assert.equal(stub.invoiceCount(), 1);
});

test("an underpayment stays partial and never completes", async () => {
  const stub = createPool({ taxType: "exclusive" });
  const result = await checkout(stub, {
    payments: [{ payment_method_id: 1, amount_minor: 100 }],
  });

  assert.equal(result.totals.total_minor, 10500);
  assert.equal(stub.paymentCount(), 1);
  assert.equal(stub.completedCount(), 0, "a short tender never completes the order");
});

test("a full payment settles the order", async () => {
  const stub = createPool({ taxType: "exclusive" });
  const result = await checkout(stub, {
    payments: [{ payment_method_id: 1, amount_minor: 10500 }],
  });

  assert.equal(result.totals.total_minor, 10500);
  assert.equal(stub.paymentCount(), 1);
  assert.equal(stub.completedCount(), 1, "a full tender completes the order");
});

test("a replayed client_request_id returns the original order", async () => {
  const stub = createPool({ taxType: "exclusive" });
  const client_request_id = `replayed-${Date.now()}`;
  const first = await checkout(stub, { client_request_id });
  assert.equal(first.idempotent, false);
  assert.ok(first.orderId > 0);

  stub.setReplay([{ id: first.orderId, invoice_id: INVOICE_ID }]);
  const second = await checkout(stub, { client_request_id });

  assert.equal(second.idempotent, true);
  assert.equal(second.orderId, first.orderId);
  assert.equal(second.invoiceId, INVOICE_ID);
  assert.equal(stub.insertCount(), 1, "replay must not create a second order");
  assert.equal(stub.invoiceCount(), 1, "replay must not create a second invoice");
});
