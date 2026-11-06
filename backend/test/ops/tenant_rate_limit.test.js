/**
 * OPS-04 — per-tenant rate limiting. The DoD is a load property: one tenant
 * exhausting its quota must have no effect on another tenant. This test
 * drives the limiter with a tiny quota (max 3) and proves tenant B is
 * unaffected when tenant A is exhausted, plus IP fallback + window reset.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { createTenantRateLimiter } = require("../../src/middlewares/tenant_rate_limiter");

function run(middleware, req) {
  let status = null;
  let body = null;
  let nextCalled = false;
  const res = {
    headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    status(code) { status = code; return this; },
    json(payload) { body = payload; return this; },
  };
  middleware(req, res, () => { nextCalled = true; });
  return { status, body, nextCalled };
}

test("one tenant exhausting its quota does not affect another tenant", () => {
  const { middleware } = createTenantRateLimiter({ windowMs: 60_000, max: 3 });
  const asTenant = (id) => ({ user: { tenant_id: id }, ip: "10.0.0.1" });

  // Tenant A: 3 pass, 4th is limited.
  assert.equal(run(middleware, asTenant(1)).nextCalled, true);
  assert.equal(run(middleware, asTenant(1)).nextCalled, true);
  assert.equal(run(middleware, asTenant(1)).nextCalled, true);
  const limited = run(middleware, asTenant(1));
  assert.equal(limited.status, 429);
  assert.equal(limited.body.code, "TENANT_RATE_LIMITED");

  // Same IP, different tenant: still served (the noisy-neighbour property).
  assert.equal(run(middleware, asTenant(2)).nextCalled, true);
  assert.equal(run(middleware, asTenant(2)).nextCalled, true);
});

test("unauthenticated callers fall back to per-IP buckets", () => {
  const { middleware } = createTenantRateLimiter({ windowMs: 60_000, max: 2 });
  const asIp = (ip) => ({ user: null, ip });

  assert.equal(run(middleware, asIp("1.1.1.1")).nextCalled, true);
  assert.equal(run(middleware, asIp("1.1.1.1")).nextCalled, true);
  assert.equal(run(middleware, asIp("1.1.1.1")).status, 429);
  // a different IP is unaffected
  assert.equal(run(middleware, asIp("2.2.2.2")).nextCalled, true);
});

test("the bucket resets after the window", () => {
  const { check } = createTenantRateLimiter({ windowMs: 1000, max: 1 });
  assert.equal(check("tenant:9", 1000).limited, false);
  assert.equal(check("tenant:9", 1500).limited, true);
  assert.equal(check("tenant:9", 2001).limited, false);
});
