/**
 * Order and invoice settlement agree (MON-03).
 *
 * `payment_status` is derived from the payments that were actually captured.
 * This file pins the two properties the checkout depends on:
 *
 *   1. A partial tender leaves BOTH sides open — the invoice is
 *      `partially_paid` and the order is `partial`. It never says "paid".
 *   2. A full tender settles both — `paid` / `paid`.
 *
 * The fake pool is parameter aware: a statement that names the wrong invoice
 * or order id returns nothing, so the test catches a service that forgets to
 * carry the id (which is exactly what `createPaymentDB` used to do).
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const path_ = require("path");

require("dotenv").config({ path: path_.join(__dirname, "..", "..", ".env") });

const BACKEND_ROOT = path_.resolve(__dirname, "..", "..");
const pool = require("../../src/db/pool");
const paymentService = require("../../src/services/payment.service");

const TENANT_ID = 7;
const INVOICE_ID = 901;
const ORDER_ID = 901;
const TOTAL_MAJOR = 1000; // 1000.00

const CASH = {
  id: 1,
  title: "Cash",
  code: "CASH",
  method_type: "cash",
  gateway: null,
  legacy_payment_type_id: 99,
};

/**
 * A pool whose answers depend on the SQL *and* the bound parameters.
 *
 * @param {{paidMajor: number}} state
 */
function createPool(state) {
  const calls = [];

  const invoice = {
    id: INVOICE_ID,
    total: TOTAL_MAJOR,
    discount_total: 0,
    tip_total: 0,
    is_credit_note: 0,
    status: "open",
  };

  const resolve = (sql, params = []) => {
    if (/FROM invoices WHERE id = \?/.test(sql)) {
      return params[0] === INVOICE_ID ? [invoice] : [];
    }
    if (/FROM payment_methods WHERE id = \?/.test(sql)) {
      return params[0] === CASH.id ? [CASH] : [];
    }
    if (/FROM payments\s+WHERE invoice_id = \?/.test(sql)) {
      return params[0] === INVOICE_ID
        ? [{ paid: state.paidMajor, tips: 0, payment_count: 1 }]
        : [];
    }
    if (/FROM cash_sessions/.test(sql)) return [];
    if (/FROM payments\s+WHERE order_id = \?/.test(sql)) {
      return params[0] === ORDER_ID ? [{ paid: state.paidMajor }] : [];
    }
    /* A payment may settle the invoice instead of one order; the service sums
       both with a self-join on the order, so the stub answers the join shape. */
    if (/FROM payments p\s+JOIN orders o/.test(sql)) {
      return params[0] === ORDER_ID ? [{ paid: state.paidMajor }] : [];
    }
    if (/SELECT id FROM orders WHERE invoice_id = \?/.test(sql)) {
      return params[0] === INVOICE_ID ? [{ id: ORDER_ID }] : [];
    }
    if (/FROM orders o LEFT JOIN invoices i/.test(sql)) {
      return params[0] === ORDER_ID ? [{ total: TOTAL_MAJOR }] : [];
    }
    if (/SELECT \* FROM payments WHERE id = \?/.test(sql)) {
      return [
        {
          id: 1,
          tenant_id: TENANT_ID,
          invoice_id: INVOICE_ID,
          order_id: ORDER_ID,
          amount: state.paidMajor,
          tip_amount: 0,
          status: "captured",
        },
      ];
    }
    /* inserts, updates, audit rows */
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

  return {
    calls,
    query: (sql, params) => conn.query(sql, params).then(([rows]) => rows),
    queryOne: async (sql, params) => {
      const [rows] = await conn.query(sql, params);
      return rows.length ? rows[0] : null;
    },
    withTransaction: (fn) => fn(conn),
  };
}

/**
 * Record one payment and return the two statuses that were written.
 *
 * @param {number} amountMajor the amount tendered, in major units
 * @param {number} paidMajor   the invoice/order paid total after the payment
 */
async function settle(amountMajor, paidMajor) {
  const stub = createPool({ paidMajor });
  pool.setPool(stub);

  try {
    await paymentService.createPaymentDB(TENANT_ID, {
      invoice_id: INVOICE_ID,
      order_id: ORDER_ID,
      payment_method_id: 1,
      amount_minor: Math.round(amountMajor * 100),
      username: "cashier",
    });

    const invoiceWrite = stub.calls.find((c) => c.sql.includes("UPDATE invoices SET paid_amount"));
    const orderWrite = stub.calls.find((c) => c.sql.includes("UPDATE orders SET payment_status"));

    assert.ok(invoiceWrite, "the invoice totals must be synced");
    assert.ok(orderWrite, "the order payment status must be synced");

    return {
      /* (paid_amount, status, tip_total, payment_type_id, invoice_id, tenant_id) */
      invoice: invoiceWrite.params[1],
      /* (payment_status, order_id, tenant_id) */
      order: orderWrite.params[0],
    };
  } finally {
    pool.setPool(null);
  }
}

test("a partial tender leaves the order and the invoice open", async () => {
  const statuses = await settle(1, 1);

  assert.equal(statuses.invoice, "partially_paid");
  assert.equal(statuses.order, "partial");
  assert.notEqual(statuses.order, "paid", "a 1-rupee tender must not mark the bill paid");
});

test("a full tender settles the order and the invoice together", async () => {
  const statuses = await settle(TOTAL_MAJOR, TOTAL_MAJOR);

  assert.equal(statuses.invoice, "paid");
  assert.equal(statuses.order, "paid");
});

/* -------------------------------------------------------------------------- */
/* The checkout itself                                                         */
/* -------------------------------------------------------------------------- */

/**
 * The checkout writes to the database directly, so its two ordering rules are
 * asserted on the source. They are the exact defects MON-03 names, and both
 * are invisible in a stubbed `conn` (the stub cannot tell which UPDATE wins).
 */
test("the checkout never asserts payment_status and links the invoice first", () => {
  const source = fs.readFileSync(
    path.join(BACKEND_ROOT, "src", "services", "pos.service.js"),
    "utf8"
  );

  assert.equal(
    /UPDATE\s+orders[\s\S]{0,240}?payment_status\s*=/i.test(source),
    false,
    "the checkout must derive payment_status from the payments, never write it"
  );

  const linkIndex = source.indexOf("UPDATE orders SET invoice_id");
  const paymentsIndex = source.indexOf("/* the payments */");

  assert.ok(linkIndex !== -1, "the checkout must link the invoice to the order");
  assert.ok(paymentsIndex !== -1, "the payments section must exist");
  assert.ok(
    linkIndex < paymentsIndex,
    "the invoice must be linked before the payments are recorded, so the amount due is not zero"
  );
});

/**
 * An invoice can be settled without naming an order (the POS records one
 * payment for the whole bill). The order status sync must therefore count
 * invoice-level payments as well; the previous query only summed
 * `payments.order_id` and left those orders `pending` forever.
 */
test("an invoice-level payment also settles the orders on that invoice", () => {
  const source = fs.readFileSync(
    path.join(BACKEND_ROOT, "src", "services", "payment.service.js"),
    "utf8"
  );

  const sync = source.slice(source.indexOf("async function syncOrderPaymentStatus"));
  assert.match(
    sync,
    /p\.order_id IS NULL AND p\.invoice_id IS NOT NULL AND p\.invoice_id = o\.invoice_id/,
    "syncOrderPaymentStatus must include invoice-level payments"
  );
});
