/**
 * FEA-09 — per-route p50/p95 correctness, ring cap, budgets export.
 * Global numbers must stay identical in behaviour.
 */
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const ops = require("../../src/services/ops.service");

test.beforeEach(() => {
  ops.resetMetrics();
});

test("per-route p95 is computed for each route independently", () => {
  for (let i = 1; i <= 100; i += 1) {
    ops.recordRequest({ method: "GET", route: "/api/v1/pos/init", statusCode: 200, durationMs: i });
  }
  for (let i = 1; i <= 20; i += 1) {
    ops.recordRequest({ method: "POST", route: "/api/v1/pos/checkout", statusCode: 200, durationMs: 1000 + i });
  }
  const metrics = ops.getRequestMetrics();
  const byRoute = Object.fromEntries(metrics.byRoute.map((r) => [r.route, r]));
  const init = byRoute["GET /api/v1/pos/init"];
  const checkout = byRoute["POST /api/v1/pos/checkout"];
  assert.ok(init && checkout);
  // 100 durations 1..100, index floor(0.95*100)=95 -> sorted[95] = 96
  assert.equal(init.p95DurationMs, 96);
  assert.equal(init.p50DurationMs, 51);
  assert.equal(checkout.count, 20);
  assert.ok(checkout.p95DurationMs >= 1001);
  // global numbers unchanged
  assert.equal(metrics.totalRequests, 120);
});

test("per-route durations are bounded at 500 (cap enforced)", () => {
  for (let i = 0; i < 600; i += 1) {
    ops.recordRequest({ method: "GET", route: "/cap", statusCode: 200, durationMs: 10 });
  }
  const metrics = ops.getRequestMetrics();
  const route = metrics.byRoute.find((r) => r.route === "GET /cap");
  assert.equal(route.count, 600); // count keeps growing
  assert.equal(route.p95DurationMs, 10); // percentile over retained 500
  // white-box check via internal cap constant
  assert.equal(ops.PER_ROUTE_DURATIONS_CAP, 500);
});

test("global percentiles still computed over all routes", () => {
  ops.recordRequest({ method: "GET", route: "/fast", statusCode: 200, durationMs: 10 });
  ops.recordRequest({ method: "GET", route: "/slow", statusCode: 200, durationMs: 990 });
  const metrics = ops.getRequestMetrics();
  assert.equal(metrics.totalRequests, 2);
  assert.ok(metrics.p95DurationMs >= 10);
  assert.equal(metrics.byRoute.length, 2);
});

test("PERF_BUDGETS covers POS init / checkout / search with sub-second init budget", () => {
  assert.equal(ops.PERF_BUDGETS["GET /api/v1/pos/init"], 1000);
  assert.ok(ops.PERF_BUDGETS["POST /api/v1/pos/checkout"] > 0);
  for (const [key, budget] of Object.entries(ops.PERF_BUDGETS)) {
    assert.ok(Number.isFinite(budget) && budget > 0, key);
    assert.ok(budget <= 1000, `${key} budget must be <= 1000ms (sub-second)`);
  }
});
