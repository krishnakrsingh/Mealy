/**
 * OPS-04 — per-tenant rate limiting (noisy-neighbour protection).
 *
 * The global limiter in app.js keys by IP. Behind a proxy every tenant
 * shares one bucket, so one noisy tenant throttles everyone else. This
 * limiter keys by the *verified* tenant_id (set by isAuthenticated after
 * token verification), with an IP fallback for unauthenticated callers.
 * Public/guest routes keep their own separate bucket (publicLimiter in
 * app.js); this bucket is only for authenticated staff traffic.
 *
 * The store is in-memory per process: good enough for the single-instance
 * default, and sufficient as a noisy-neighbour guard when scaled (each
 * instance enforces the same per-tenant cap). Limits are tunable via env:
 *   TENANT_RATE_LIMIT_MAX (default 2000), TENANT_RATE_LIMIT_WINDOW_MS (60000)
 *
 * REDIS MIGRATION PATH (not implemented — optional dependency, no code
 * change required today): when the deployment moves to multiple processes
 * or instances sharing one quota, replace the in-memory `buckets` Map
 * (see `check()`) with Redis INCR + EXPIRE per key
 * (`tenant:<id>` / `ip:<addr>`) for the same window semantics. Redis is
 * an optional dependency; this module intentionally does not require it —
 * keep the in-memory implementation as the default and behind the same
 * `createTenantRateLimiter` factory so callers never change.
 */

"use strict";

function createTenantRateLimiter(options = {}) {
  const windowMs = Number(options.windowMs || process.env.TENANT_RATE_LIMIT_WINDOW_MS || 60_000);
  const max = Number(options.max || process.env.TENANT_RATE_LIMIT_MAX || 2000);
  const buckets = new Map();

  function keyFor(req) {
    const tenantId = req.user?.tenant_id;
    if (tenantId !== undefined && tenantId !== null && tenantId !== "") {
      return `tenant:${tenantId}`;
    }
    return `ip:${req.ip || "unknown"}`;
  }

  function check(key, now = Date.now()) {
    const bucket = buckets.get(key);
    if (!bucket || bucket.reset <= now) {
      buckets.set(key, { count: 1, reset: now + windowMs });
      return { limited: false, count: 1, remaining: Math.max(0, max - 1) };
    }
    bucket.count += 1;
    if (bucket.count > max) {
      return { limited: true, count: bucket.count, remaining: 0, retryAfterMs: bucket.reset - now };
    }
    return { limited: false, count: bucket.count, remaining: max - bucket.count };
  }

  function middleware(req, res, next) {
    const key = keyFor(req);
    const result = check(key);
    res.setHeader("X-RateLimit-Limit", String(max));
    res.setHeader("X-RateLimit-Remaining", String(result.remaining));
    if (result.limited) {
      res.setHeader("Retry-After", String(Math.ceil(result.retryAfterMs / 1000)));
      return res.status(429).json({
        success: false,
        code: "TENANT_RATE_LIMITED",
        message: "Too many requests for this tenant, please slow down",
      });
    }
    return next();
  }

  return { middleware, check, keyFor, buckets, max, windowMs };
}

const defaultLimiter = createTenantRateLimiter();

module.exports = { createTenantRateLimiter, defaultLimiter, tenantRateLimit: defaultLimiter.middleware };
