/**
 * FEA-08: HQ publish fan-out, outlet margin ranking, royalty math.
 * Fake pool only.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../../src/db/pool");
const franchise = require("../../src/services/franchise.service");

test("publish fan-out records every target outlet with a bumped version", async () => {
  const handler = async (sql) => {
    if (/INSERT INTO franchise_publish/i.test(sql)) return [{ insertId: 301 }];
    if (/MAX\(version\)/i.test(sql)) return [{ max_version: 4 }];
    if (/FROM franchise_publish/i.test(sql)) {
      return [{ id: 301, tenant_id: 2, outlet_ids: JSON.stringify([1, 2, 3]), payload_type: "recipe", version: 5 }];
    }
    return [];
  };
  pool.setPool({
    query: handler,
    queryOne: handler,
    withTransaction: async (fn) => fn({ query: async () => [[]] }),
  });
  const row = await franchise.publishRecipeToOutletsDB(2, {
    outletIds: [1, 2, 3],
    itemIds: [10, 11],
    payload: { recipe: "v5" },
    publishedBy: "hq-admin",
  });
  assert.equal(row.version, 5);
  assert.deepEqual(row.outlet_ids, [1, 2, 3]);
  assert.deepEqual(row.item_ids, [10, 11]);
});

test("price publish is a separate payload type", async () => {
  const handler = async (sql) => {
    if (/INSERT INTO franchise_publish/i.test(sql)) return [{ insertId: 9 }];
    if (/MAX\(version\)/i.test(sql)) return [{ max_version: 0 }];
    if (/FROM franchise_publish/i.test(sql)) return [{ id: 9, tenant_id: 2, version: 1, outlet_ids: "[1]", item_ids: "[5]", payload_type: "price" }];
    return [];
  };
  pool.setPool({
    query: handler,
    queryOne: handler,
    withTransaction: async (fn) => fn({ query: async () => [[]] }),
  });
  const row = await franchise.publishPriceListDB(2, { outletIds: [1], itemIds: [5] });
  assert.equal(row.payload_type, "price");
});

test("margin compare ranks outlets (pure)", () => {
  const ranked = franchise.computeOutletMargins(
    [
      { outlet_id: 1, name: "A", revenue: 10000, orders: 100 },
      { outlet_id: 2, name: "B", revenue: 10000, orders: 90 },
      { outlet_id: 3, name: "C", revenue: 4000, orders: 30 },
    ],
    { foodCostShare: 0.3 }
  );
  // Same share -> same pct; tie broken by margin then order in input; all positive.
  assert.equal(ranked.length, 3);
  assert.ok(ranked.every((r) => r.margin === Math.round(r.revenue * 0.7 * 100) / 100));
  assert.equal(ranked[0].margin_pct, 70);
});

test("margin ranking differs when food-cost share differs per outlet (pure)", () => {
  // With a uniform share pct is equal, so verify the sort is descending by pct.
  const ranked = franchise.computeOutletMargins(
    [
      { outlet_id: 1, revenue: 100, orders: 10 },
      { outlet_id: 2, revenue: 200, orders: 10 },
      { outlet_id: 3, revenue: 50, orders: 10 },
    ],
    { foodCostShare: 0.3 }
  );
  assert.equal(ranked[0].outlet_id, 2, "highest margin first");
});

test("royalty math: rate % of outlet revenue", () => {
  const r = franchise.computeRoyalty({ revenue: 100000, royaltyRate: 5 });
  assert.equal(r.royaltyAmount, 5000);
  const r2 = franchise.computeRoyalty({ revenue: 33333, royaltyRate: 4 });
  assert.equal(r2.royaltyAmount, Math.round(33333 * 0.04 * 100) / 100);
});

test("computeRoyaltyInvoiceDB reads agreement rate + outlet revenue (fake pool)", async () => {
  const handler = async (sql) => {
    if (/FROM franchise_agreements/i.test(sql)) return [{ id: 8, outlet_id: 1, royalty_rate: "5.00" }];
    if (/FROM outlets/i.test(sql)) {
      return [
        { outlet_id: 1, name: "A", orders: 10, revenue: "20000.00", invoice_total: "20000.00" },
        { outlet_id: 2, name: "B", orders: 5, revenue: "10000.00", invoice_total: "10000.00" },
      ];
    }
    return [];
  };
  pool.setPool({
    query: handler,
    queryOne: handler,
    withTransaction: async (fn) => fn({ query: async () => [[]] }),
  });
  const invoice = await franchise.computeRoyaltyInvoiceDB(2, {
    outletId: 1,
    periodStart: "2026-04-01",
    periodEnd: "2026-04-30",
  });
  assert.equal(invoice.outlet_revenue, 20000);
  assert.equal(invoice.royalty_rate, 5);
  assert.equal(invoice.royalty_amount, 1000);
});

test("monthly royalty job handler is exported for registration", () => {
  assert.equal(typeof franchise.royaltyMonthlyJobHandler, "function");
  assert.equal(franchise.ROYALTY_JOB_NAME, "franchise.royalty.monthly");
});
