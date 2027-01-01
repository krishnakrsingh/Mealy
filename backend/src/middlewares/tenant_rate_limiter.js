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
 * The store is in-memory per process by default: good enough for the single-instance
 * default, and sufficient as a noisy-neighbour guard when scaled (each
 * instance enforces the same per-tenant cap). Limits are tunable via env:
 *   TENANT_RATE_LIMIT_MAX (default 2000), TENANT_RATE_LIMIT_WINDOW_MS (60000)
 *
 * Eviction sweep (wave-2): expired buckets are deleted on a sweep timer
 * (every windowMs) so a high-cardinality tenant/IP keyspace cannot leak the
 * `buckets` Map forever. The sweep is `unref`ed and does not keep the process
 * alive; pass `{ sweep: false }` to disable it in tests.
 *
 * REDIS MIGRATION PATH (implemented — optional dependency, no code change required):
 * when `REDIS_URL` is set, `checkAsync()` and the `middleware` use Redis
 * INCR + PEXPIRE per key (`ratelimit:tenant:<id>` / `ratelimit:ip:<addr>`)
 * for the same window semantics, so 2+ instances share one quota. When
 * `REDIS_URL` is unset, or the `redis` package is missing/unreachable, the
 * in-memory `buckets` Map is used and a warning is logged once (no crash).
 * `check()` stays synchronous (in-memory) for callers that cannot await;
 * callers in an async context (auth.middleware's `isAuthenticated`) should
 * `await limiter.checkAsync(key)` so the Redis shared quota is used.
 */

"use strict";

function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${label || "operation"} timed out after ${ms}ms`)),
      ms
    );
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

function createTenantRateLimiter(options = {}) {
  const windowMs = Number(options.windowMs || process.env.TENANT_RATE_LIMIT_WINDOW_MS || 60_000);
  const max = Number(options.max || process.env.TENANT_RATE_LIMIT_MAX || 2000);
  const buckets = new Map();
  const logger = options.logger || console;

  let redisClient = options.redisClient || null;
  let redisUrl = (options.redisUrl || "").trim() || null;
  if (!redisUrl && !redisClient) {
    redisUrl = (process.env.REDIS_URL || "").trim() || null;
  }
  let ownsRedisClient = false;
  let redisReady = Boolean(redisClient); // injected clients are assumed ready
  let redisFailed = false;
  let redisConnectPromise = null;
  let redisWarned = false;

  /** Evict buckets whose window has expired. Safe to call repeatedly. */
  function sweep(now = Date.now()) {
    let evicted = 0;
    for (const [key, bucket] of buckets) {
      if (bucket.reset <= now) {
        buckets.delete(key);
        evicted += 1;
      }
    }
    return evicted;
  }

  let sweepTimer = null;
  if (options.sweep !== false && Number.isFinite(windowMs) && windowMs > 0) {
    sweepTimer = setInterval(() => sweep(), windowMs);
    if (typeof sweepTimer.unref === "function") sweepTimer.unref();
  }

  async function stop() {
    if (sweepTimer) {
      clearInterval(sweepTimer);
      sweepTimer = null;
    }
    if (ownsRedisClient && redisClient) {
      try {
        if (typeof redisClient.quit === "function") await redisClient.quit();
        else if (typeof redisClient.close === "function") await redisClient.close();
        else if (typeof redisClient.disconnect === "function") await redisClient.disconnect();
      } catch (err) {
        console.warn(`[rate-limit] redis disconnect error: ${err?.message || err}`);
      }
      redisClient = null;
      redisReady = false;
    }
  }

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

  async function ensureRedisClient() {
    if (redisClient && redisReady) return redisClient;
    if (redisFailed) return null;
    if (!redisUrl && !redisClient) return null;
    if (redisConnectPromise) return redisConnectPromise;
    redisConnectPromise = (async () => {
      try {
        if (!redisClient) {
          const { createClient } = require("redis");
          redisClient = createClient({ url: redisUrl });
          ownsRedisClient = true;
          if (typeof redisClient.on === "function") {
            redisClient.on("error", (error) =>
              logger.warn?.(`[rate-limiter] redis error: ${error.message}`)
            );
          }
        }
        if (typeof redisClient.connect === "function") {
          const isOpen = redisClient.isOpen === true || redisClient.isReady === true;
          if (!isOpen) {
            await withTimeout(redisClient.connect(), 5000, "redis connect");
          }
        }
        redisReady = true;
        logger.log?.("[rate-limiter] Redis backend enabled (shared quota across instances).");
        return redisClient;
      } catch (error) {
        redisFailed = true;
        redisReady = false;
        logger.warn?.(
          `[rate-limiter] Redis unavailable (${error.message}); falling back to per-process Map.`
        );
        return null;
      }
    })();
    return redisConnectPromise;
  }

  async function redisIncr(client, redisKey) {
    if (typeof client.incr === "function") return client.incr(redisKey);
    if (typeof client.INCR === "function") return client.INCR(redisKey);
    if (typeof client.increment === "function") return client.increment(redisKey);
    throw new Error("redis client does not implement incr");
  }

  async function redisPExpire(client, redisKey) {
    if (typeof client.pExpire === "function") return client.pExpire(redisKey, windowMs);
    if (typeof client.pexpire === "function") return client.pexpire(redisKey, windowMs);
    if (typeof client.expire === "function") return client.expire(redisKey, Math.ceil(windowMs / 1000));
    if (typeof client.EXPIRE === "function") return client.EXPIRE(redisKey, Math.ceil(windowMs / 1000));
    return null;
  }

  async function redisPttl(client, redisKey) {
    if (typeof client.pttl === "function") return Number(await client.pttl(redisKey));
    if (typeof client.PTTL === "function") return Number(await client.PTTL(redisKey));
    return -1;
  }

  /**
   * Async check: Redis INCR + PEXPIRE when REDIS_URL is set, otherwise the
   * synchronous in-memory check. Never throws: Redis failures fall back to
   * the in-memory check for that request (fail-open + warn).
   */
  async function checkAsync(key, now = Date.now()) {
    const client = await ensureRedisClient();
    if (!client) return check(key, now);
    try {
      const redisKey = `ratelimit:${key}`;
      let count = Number(await redisIncr(client, redisKey));
      if (!Number.isFinite(count)) throw new Error("invalid INCR result");
      if (count === 1) {
        await redisPExpire(client, redisKey);
      }
      let ttl = await redisPttl(client, redisKey);
      if (ttl === -1) {
        // No expiry (e.g. crash between INCR and EXPIRE): restore it.
        await redisPExpire(client, redisKey);
        ttl = windowMs;
      }
      if (count > max) {
        return { limited: true, count, remaining: 0, retryAfterMs: ttl > 0 ? ttl : windowMs };
      }
      return { limited: false, count, remaining: max - count };
    } catch (error) {
      logger.warn?.(
        `[rate-limiter] redis check failed (${error.message}); using per-process Map for this request.`
      );
      return check(key, now);
    }
  }

  async function middleware(req, res, next) {
    try {
      const key = keyFor(req);
      let result;
      // Keep the memory path synchronous-ish in behaviour (the async wrapper
      // still runs this branch without awaiting Redis) so existing sync tests
      // observe next() immediately; the Redis path awaits the shared store.
      if (redisClient || redisUrl) {
        result = await checkAsync(key);
      } else {
        result = check(key);
      }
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
    } catch (error) {
      // Never block a request because the limiter itself broke: fail open.
      logger.warn?.(`[rate-limiter] middleware failed (${error.message}); failing open.`);
      return next();
    }
  }

  function getBackend() {
    if (redisReady) return "redis";
    if (redisFailed) return "memory-fallback";
    if (redisClient || redisUrl) return "redis-pending";
    return "memory";
  }

  return { middleware, check, checkAsync, keyFor, buckets, max, windowMs, sweep, stop, getBackend };
}

const defaultLimiter = createTenantRateLimiter();

module.exports = { createTenantRateLimiter, defaultLimiter, tenantRateLimit: defaultLimiter.middleware };
