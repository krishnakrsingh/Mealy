/**
 * The pure decision helpers of the new analytics reports.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  classifyMenuItem,
  recommendHeadcount,
  computeRetentionMetrics,
} = require("../../src/services/reports.service");

test("a popular and profitable item is a star", () => {
  assert.equal(classifyMenuItem(1.2, 1.1), "star");
  assert.equal(classifyMenuItem(1, 1), "star");
});

test("an unpopular but profitable item is a plowhorse", () => {
  assert.equal(classifyMenuItem(0.8, 1.2), "plowhorse");
});

test("a popular but unprofitable item is a puzzle", () => {
  assert.equal(classifyMenuItem(1.4, 0.7), "puzzle");
});

test("an unpopular and unprofitable item is a dog", () => {
  assert.equal(classifyMenuItem(0.5, 0.4), "dog");
});

test("the headcount recommendation grows with the number of orders", () => {
  const busy = recommendHeadcount({ orders: 60 });
  const quiet = recommendHeadcount({ orders: 5 });
  assert.ok(busy > quiet);
  assert.equal(busy, Math.ceil(60 * 2.5 / 3));
});

test("the headcount recommendation is never negative", () => {
  assert.equal(recommendHeadcount({ orders: 0 }), 0);
  assert.equal(recommendHeadcount({ orders: -10 }), 0);
  assert.equal(recommendHeadcount({}), 0);
});

test("the headcount recommendation honours the covers per server", () => {
  const one = recommendHeadcount({ orders: 10, averageCoversPerOrder: 1, coversPerServer: 5 });
  assert.equal(one, 2);
});

test("the retention metrics compute the repeat rate", () => {
  const metrics = computeRetentionMetrics({
    totalCustomers: 100,
    newCustomers: 40,
    orderingCustomers: 50,
    repeatCustomers: 20,
    revenue: 100000,
  });

  assert.equal(metrics.totalCustomers, 100);
  assert.equal(metrics.newCustomers, 40);
  assert.equal(metrics.returningCustomers, 60);
  assert.equal(metrics.repeatRate, 40);
  assert.equal(metrics.averageLifetimeValue, 1000);
});

test("the retention metrics do not divide by zero", () => {
  const metrics = computeRetentionMetrics({});
  assert.equal(metrics.repeatRate, 0);
  assert.equal(metrics.averageLifetimeValue, 0);
  assert.equal(metrics.totalCustomers, 0);
});

test("the average revenue per ordering customer is computed", () => {
  const metrics = computeRetentionMetrics({
    totalCustomers: 10,
    orderingCustomers: 4,
    revenue: 800,
  });

  assert.equal(metrics.averageRevenuePerOrderingCustomer, 200);
});
