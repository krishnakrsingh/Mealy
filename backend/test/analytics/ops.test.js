/**
 * The request metrics collector and the ops helper behaviour that does not
 * need a database.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const ops = require("../../src/services/ops.service");

test.beforeEach(() => {
  ops.resetMetrics();
});

test("the collector starts empty", () => {
  const metrics = ops.getRequestMetrics();
  assert.equal(metrics.totalRequests, 0);
  assert.equal(metrics.errorRequests, 0);
  assert.equal(metrics.errorRate, 0);
  assert.equal(metrics.slowRequestCount, 0);
});

test("a request is counted", () => {
  ops.recordRequest({ method: "GET", route: "/health", statusCode: 200, durationMs: 12 });
  const metrics = ops.getRequestMetrics();

  assert.equal(metrics.totalRequests, 1);
  assert.equal(metrics.errorRequests, 0);
  assert.equal(metrics.averageDurationMs, 12);
  assert.equal(metrics.byRoute.length, 1);
  assert.equal(metrics.byRoute[0].route, "GET /health");
});

test("a 5xx response counts as an error", () => {
  ops.recordRequest({ method: "POST", route: "/x", statusCode: 500, durationMs: 10 });
  ops.recordRequest({ method: "POST", route: "/x", statusCode: 201, durationMs: 10 });

  const metrics = ops.getRequestMetrics();
  assert.equal(metrics.totalRequests, 2);
  assert.equal(metrics.errorRequests, 1);
  assert.equal(metrics.errorRate, 50);
});

test("a slow request is counted against the threshold", () => {
  ops.recordRequest({ method: "GET", route: "/slow", statusCode: 200, durationMs: 5000 });
  const metrics = ops.getRequestMetrics();

  assert.equal(metrics.slowRequestCount, 1);
  assert.equal(metrics.slowRequestThresholdMs, ops.SLOW_REQUEST_THRESHOLD_MS);
});

test("the routes are aggregated", () => {
  ops.recordRequest({ method: "GET", route: "/a", statusCode: 200, durationMs: 10 });
  ops.recordRequest({ method: "GET", route: "/a", statusCode: 500, durationMs: 30 });
  ops.recordRequest({ method: "GET", route: "/b", statusCode: 200, durationMs: 20 });

  const metrics = ops.getRequestMetrics();
  assert.equal(metrics.byRoute.length, 2);
  assert.equal(metrics.byRoute[0].route, "GET /a");
  assert.equal(metrics.byRoute[0].count, 2);
  assert.equal(metrics.byRoute[0].errors, 1);
  assert.equal(metrics.byRoute[0].averageDurationMs, 20);
});

test("the percentiles are computed over the collected durations", () => {
  for (let i = 1; i <= 100; i += 1) {
    ops.recordRequest({ method: "GET", route: "/x", statusCode: 200, durationMs: i });
  }
  const metrics = ops.getRequestMetrics();

  assert.equal(metrics.totalRequests, 100);
  assert.ok(metrics.p50DurationMs >= 1 && metrics.p50DurationMs <= 100);
  assert.ok(metrics.p95DurationMs >= metrics.p50DurationMs);
  assert.equal(metrics.averageDurationMs, 51);
});

test("the metrics middleware measures the response", async () => {
  const listeners = {};
  const res = {
    statusCode: 200,
    on(event, handler) {
      listeners[event] = handler;
    },
  };
  const req = { method: "GET", path: "/health", route: { path: "/health" } };

  ops.metricsMiddleware(req, res, () => {});
  listeners.finish();

  const metrics = ops.getRequestMetrics();
  assert.equal(metrics.totalRequests, 1);
  assert.equal(metrics.byRoute[0].route, "GET /health");
});
