/**
 * Suppliers / vendors (5.1) and supplier balance reconciliation (5.20).
 *
 * The pure helpers are tested directly; the balance reconciliation runs
 * against a stubbed pool (no MySQL needed).
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../../src/db/pool");
const vendor = require("../../src/services/vendor.service");
const { toMinor } = require("../../src/utils/money");

/* -------------------------------------------------------------------------- */
/* Payload normalisation                                                      */
/* -------------------------------------------------------------------------- */

test("only known, writable supplier columns survive the payload", () => {
  const fields = vendor.pickSupplierFields({
    name: "  Spice Traders  ",
    phone: "98765",
    evil_column: "DROP TABLE",
    is_active: false,
  });

  assert.equal(fields.name, "  Spice Traders  ", "the value is passed through untouched");
  assert.equal(fields.phone, "98765");
  assert.equal(fields.is_active, 0);
  assert.equal("evil_column" in fields, false);
});

test("the credit limit is normalised through the money helpers", () => {
  const fields = vendor.pickSupplierFields({ credit_limit: "1234.56" });
  assert.equal(toMinor(fields.credit_limit), 123456);
});

test("an empty string clears an optional column instead of writing ''", () => {
  const fields = vendor.pickSupplierFields({ gstin: "", email: "" });
  assert.equal(fields.gstin, null);
  assert.equal(fields.email, null);
});

test("the sort clause only accepts the whitelisted columns", () => {
  assert.match(vendor.getSupplierSortClause("name"), /^ORDER BY s\.name ASC$/);
  assert.match(vendor.getSupplierSortClause("-balance"), /DESC$/);
  assert.match(vendor.getSupplierSortClause("balance; DROP TABLE suppliers"), /created_at/);
});

/* -------------------------------------------------------------------------- */
/* Delivery performance + price variance                                      */
/* -------------------------------------------------------------------------- */

test("the delivery performance counts only received orders", () => {
  const stats = vendor.computeDeliveryPerformance([
    { ordered_at: "2026-01-01", received_at: "2026-01-04", expected_date: "2026-01-05" },
    { ordered_at: "2026-01-10", received_at: "2026-01-13", expected_date: "2026-01-11" },
    { ordered_at: "2026-01-20", received_at: null },
    { received_at: "2026-01-30" },
  ]);

  assert.equal(stats.total_orders, 4);
  assert.equal(stats.delivered_orders, 2);
  assert.equal(stats.average_delivery_days, 3);
  assert.equal(stats.on_time_rate, 0.5, "only the first delivery made the expected date");
});

test("an empty delivery history has zeroed statistics", () => {
  const stats = vendor.computeDeliveryPerformance([]);
  assert.equal(stats.delivered_orders, 0);
  assert.equal(stats.average_delivery_days, 0);
  assert.equal(stats.on_time_rate, 0);
});

test("the price variance points up, down or flat", () => {
  assert.deepEqual(vendor.computePriceVariance(110, 100), {
    variance: 10,
    variance_percent: 10,
    direction: "up",
  });
  assert.equal(vendor.computePriceVariance(90, 100).direction, "down");
  assert.equal(vendor.computePriceVariance(100, 100).direction, "flat");
  assert.equal(vendor.computePriceVariance(50, 0).variance_percent, 0, "no previous price, no percent");
});

/* -------------------------------------------------------------------------- */
/* Balance reconciliation (stubbed pool)                                      */
/* -------------------------------------------------------------------------- */

function stubSupplierDb(supplier, receiptTotal, invoiceTotal, invoicePaid) {
  pool.setPool({
    query: async (sql, params) => {
      if (sql.includes("FROM suppliers")) return supplier ? [supplier] : [];
      if (sql.includes("FROM purchase_receipts")) return [{ total: receiptTotal }];
      if (sql.includes("FROM supplier_invoices") && sql.includes("SUM(amount_paid)")) {
        return [{ total: invoiceTotal, paid: invoicePaid }];
      }
      if (sql.includes("FROM supplier_invoices")) return [];
      if (sql.startsWith("UPDATE suppliers SET balance")) {
        supplier.balance = params[0];
        return { affectedRows: 1 };
      }
      return [];
    },
    queryOne: async (sql) => {
      if (sql.includes("FROM suppliers")) return supplier || null;
      return null;
    },
    withTransaction: async (fn) => fn({ query: async () => [[]] }),
  });
}

test("the computed balance is goods received minus what was paid", async () => {
  const supplier = { id: 3, name: "Spice Traders", balance: 999, credit_limit: 5000 };
  /* received 1200.00 of goods, paid 200.00 of the 1200.00 invoiced */
  stubSupplierDb(supplier, 1200, 1200, 200);

  try {
    const balance = await vendor.getSupplierBalanceDB(1, 3);
    assert.equal(balance.computed_balance, 1000);
    assert.equal(balance.recorded_balance, 999);
    assert.equal(balance.in_sync, false);
    assert.equal(balance.difference, 1);
    assert.equal(balance.over_credit_limit, false);
  } finally {
    pool.setPool(null);
  }
});

test("an unknown supplier is a clean 404", async () => {
  stubSupplierDb(null, 0, 0, 0);
  try {
    await assert.rejects(
      () => vendor.getSupplierBalanceDB(1, 99),
      (error) => error.status === 404 && error.code === "SUPPLIER_NOT_FOUND"
    );
  } finally {
    pool.setPool(null);
  }
});

test("a balance beyond the credit limit is flagged", async () => {
  const supplier = { id: 3, name: "Spice Traders", balance: 800, credit_limit: 500 };
  stubSupplierDb(supplier, 800, 0, 0);
  try {
    const balance = await vendor.getSupplierBalanceDB(1, 3);
    assert.equal(balance.over_credit_limit, true);
  } finally {
    pool.setPool(null);
  }
});

test("reconciling writes the computed balance back onto the supplier", async () => {
  const supplier = { id: 3, name: "Spice Traders", balance: 999, credit_limit: null };
  stubSupplierDb(supplier, 1200, 0, 0);
  try {
    const result = await vendor.reconcileSupplierBalanceDB(1, 3, "owner");
    assert.equal(result.computed_balance, 1200);
    assert.equal(result.recorded_balance, 1200, "the recorded balance is the reconciled one");
    assert.equal(result.in_sync, true);
    assert.equal(supplier.balance, 1200, "the supplier row carries the new balance");
  } finally {
    pool.setPool(null);
  }
});
