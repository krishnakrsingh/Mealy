/**
 * Wave-4 — multi-instance correctness without breaking single-instance.
 *
 * Proves, without a live Redis (and without the `redis` package installed):
 *   1. events.service `on`/`emit`/`describe` works in-memory when REDIS_URL is unset.
 *   2. events.service bridges over an injected pub/sub transport: `emit` PUBLISHes
 *      an envelope, own-origin messages are ignored (no double dispatch), and
 *      other-origin messages are dispatched locally.
 *   3. tenant_rate_limiter `check` (sync) keeps working without Redis; `checkAsync`
 *      and `middleware` use Redis INCR+PEXPIRE when a client is configured, share
 *      one counter across two limiter instances (the 2-replica property), and fall
 *      back to the in-memory check when Redis throws.
 *   4. backend/index.js contains the guarded REDIS_URL wiring (no top-level
 *      require of the adapter — boot with stub/no-Redis cannot crash on it).
 *   5. package.json / .env.example document the new deps and REDIS_URL.
 *   6. auth.middleware awaits checkAsync (async-safe, Redis shared quota);
 *      the shared INCR is proven through the limiter *middleware* path
 *      across two limiter instances (2-replica), plus docker-compose
 *      provides the profile-gated redis service and backend REDIS_URL.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const events = require("../../src/services/events.service");
const { createTenantRateLimiter } = require("../../src/middlewares/tenant_rate_limiter");

// --- helpers ---------------------------------------------------------------

function createFakeTransport() {
  const published = [];
  const subscribed = new Set();
  let handler = null;
  return {
    published,
    subscribed,
    mode: "fake-redis",
    async publish(channel, message) {
      published.push({ channel, message });
    },
    async subscribe(channel) {
      subscribed.add(channel);
    },
    setMessageHandler(fn) {
      handler = fn;
    },
    async close() {},
    deliver(channel, message) {
      if (handler) handler(channel, message);
    },
  };
}

function createFakeRedis() {
  const store = new Map(); // key -> { value, expiresAt }
  return {
    store,
    async connect() {
      return "OK";
    },
    async incr(key) {
      const now = Date.now();
      let entry = store.get(key);
      if (entry && entry.expiresAt <= now) {
        store.delete(key);
        entry = null;
      }
      if (!entry) entry = { value: 0, expiresAt: Infinity };
      entry.value += 1;
      store.set(key, entry);
      return entry.value;
    },
    async pExpire(key, ms) {
      const entry = store.get(key);
      if (entry) entry.expiresAt = Date.now() + Number(ms);
      return 1;
    },
    async pttl(key) {
      const entry = store.get(key);
      if (!entry) return -2;
      if (entry.expiresAt === Infinity) return -1;
      const remaining = entry.expiresAt - Date.now();
      return remaining <= 0 ? -2 : remaining;
    },
    async quit() {
      return "OK";
    },
  };
}

const tick = (ms = 15) => new Promise((resolve) => setTimeout(resolve, ms));

// --- 1. events in-memory fallback -------------------------------------------

test("events: in-memory fallback (no REDIS_URL) keeps on/emit/describe working", async () => {
  delete process.env.REDIS_URL;
  events._clearTransportForTests();
  events.reset();

  const seen = [];
  events.on("order.test", (payload) => {
    seen.push(payload);
  });

  events.emit("order.test", { tenant_id: 7 });
  await tick();

  assert.equal(seen.length, 1);
  assert.equal(seen[0].tenant_id, 7);
  assert.deepEqual(events.describe()["order.test"], ["anonymous"]);

  // A throwing handler must not break the publisher.
  events.on("order.test", () => {
    throw new Error("boom");
  });
  events.emit("order.test", { tenant_id: 8 });
  await tick();
  assert.equal(seen.length, 2);

  events.reset();
});

test("events: module loads without the redis package installed (no crash)", () => {
  // If `redis` were a hard dependency, this require chain would have thrown at
  // the top of the file. Here we simply assert the module API is intact.
  assert.equal(typeof events.on, "function");
  assert.equal(typeof events.emit, "function");
  assert.equal(typeof events.describe, "function");
});

// --- 2. events Redis bridge (fake transport) ---------------------------------

test("events: emit PUBLISHes an envelope when a Redis transport is configured", async () => {
  delete process.env.REDIS_URL;
  events._clearTransportForTests();
  events.reset();

  const transport = createFakeTransport();
  events._setTransportForTests(transport);

  const seen = [];
  events.on("kot.created", (payload) => {
    seen.push(payload);
  });
  // Subscribing must SUBSCRIBE the channel (once, even for a second handler).
  events.on("kot.created", () => {});
  assert.ok(transport.subscribed.has("events:kot.created"));

  events.emit("kot.created", { tenant_id: 3, kot_number: 11 });
  await tick();

  // Local dispatch happened…
  assert.equal(seen.length, 1);
  // …and exactly one envelope was published with the right contract.
  assert.equal(transport.published.length, 1);
  assert.equal(transport.published[0].channel, "events:kot.created");
  const envelope = JSON.parse(transport.published[0].message);
  assert.equal(envelope.event, "kot.created");
  assert.deepEqual(envelope.payload, { tenant_id: 3, kot_number: 11 });
  assert.equal(envelope.origin, events._getInstanceId());

  events.reset();
  events._clearTransportForTests();
});

test("events: own-origin Redis messages are ignored; other-origin messages dispatch", async () => {
  delete process.env.REDIS_URL;
  events._clearTransportForTests();
  events.reset();

  const transport = createFakeTransport();
  events._setTransportForTests(transport);

  const seen = [];
  events.on("order.paid", (payload) => {
    seen.push(payload);
  });

  events.emit("order.paid", { invoice_id: 42 });
  await tick();
  assert.equal(seen.length, 1);

  // The bus would receive its own broadcast: must NOT double-dispatch.
  transport.deliver("events:order.paid", JSON.stringify({
    v: 1,
    origin: events._getInstanceId(),
    event: "order.paid",
    payload: { invoice_id: 42 },
  }));
  await tick();
  assert.equal(seen.length, 1, "self-origin message must be ignored");

  // A message from another instance must reach local handlers.
  transport.deliver("events:order.paid", JSON.stringify({
    v: 1,
    origin: "other-instance",
    event: "order.paid",
    payload: { invoice_id: 43 },
  }));
  await tick();
  assert.equal(seen.length, 2);
  assert.equal(seen[1].invoice_id, 43);

  events.reset();
  events._clearTransportForTests();
});

// --- 3. tenant limiter: sync + Redis async -----------------------------------

test("limiter: sync check still works without Redis (single-instance default)", async () => {
  delete process.env.REDIS_URL;
  const limiter = createTenantRateLimiter({ windowMs: 60_000, max: 2, sweep: false });
  try {
    assert.equal(limiter.getBackend(), "memory");
    assert.equal(limiter.check("tenant:1").limited, false);
    assert.equal(limiter.check("tenant:1").limited, false);
    assert.equal(limiter.check("tenant:1").limited, true);
    // checkAsync without Redis delegates to the same in-memory check.
    const asyncResult = await limiter.checkAsync("tenant:2");
    assert.equal(asyncResult.limited, false);
    assert.equal(asyncResult.count, 1);
  } finally {
    await limiter.stop();
  }
});

test("limiter: Redis backend shares one INCR counter across two instances", async () => {
  delete process.env.REDIS_URL;
  const sharedRedis = createFakeRedis();
  const logger = { warn() {}, log() {}, error() {} };
  // Two limiters, one shared fake Redis — models 2+ replicas behind one Redis.
  const a = createTenantRateLimiter({ windowMs: 60_000, max: 3, sweep: false, redisClient: sharedRedis, logger });
  const b = createTenantRateLimiter({ windowMs: 60_000, max: 3, sweep: false, redisClient: sharedRedis, logger });

  try {
    assert.equal(a.getBackend(), "redis");
    const first = await a.checkAsync("tenant:5");
    assert.equal(first.limited, false);
    assert.equal(first.count, 1);
    // Instance B sees instance A's increment (the multi-instance property).
    const second = await b.checkAsync("tenant:5");
    assert.equal(second.count, 2);
    await a.checkAsync("tenant:5");
    const over = await b.checkAsync("tenant:5");
    assert.equal(over.limited, true);
    assert.equal(over.count, 4);
    assert.ok(over.retryAfterMs > 0);

    // INCR happened on the shared store under the ratelimit: prefix.
    assert.ok(sharedRedis.store.has("ratelimit:tenant:5"));
  } finally {
    await a.stop();
    await b.stop();
  }
});

test("limiter: middleware enforces the Redis quota and emits rate-limit headers", async () => {
  delete process.env.REDIS_URL;
  const sharedRedis = createFakeRedis();
  const limiter = createTenantRateLimiter({ windowMs: 60_000, max: 1, sweep: false, redisClient: sharedRedis, logger: { warn() {}, log() {} } });

  const run = (lim) =>
    new Promise((resolve) => {
      const res = {
        headers: {},
        statusCode: null,
        body: null,
        setHeader(k, v) {
          this.headers[k] = v;
        },
        status(code) {
          this.statusCode = code;
          return this;
        },
        json(payload) {
          this.body = payload;
          return this;
        },
      };
      lim.middleware({ user: { tenant_id: 9 }, ip: "10.0.0.1" }, res, () => resolve({ res, next: true }));
      // 429 path never calls next(): resolve on the next tick if needed.
      setTimeout(() => resolve({ res, next: false }), 30);
    });

  try {
    const first = await run(limiter);
    assert.equal(first.next, true);
    assert.equal(first.res.headers["X-RateLimit-Limit"], "1");
    const second = await run(limiter);
    assert.equal(second.next, false);
    assert.equal(second.res.statusCode, 429);
    assert.equal(second.res.body.code, "TENANT_RATE_LIMITED");
  } finally {
    await limiter.stop();
  }
});

test("limiter: shared INCR works across two instances through the middleware path", async () => {
  delete process.env.REDIS_URL;
  const sharedRedis = createFakeRedis();
  const logger = { warn() {}, log() {}, error() {} };
  // Two limiter instances sharing one fake Redis, exercised via `middleware`
  // (the same async path auth.middleware now awaits via checkAsync).
  const a = createTenantRateLimiter({ windowMs: 60_000, max: 3, sweep: false, redisClient: sharedRedis, logger });
  const b = createTenantRateLimiter({ windowMs: 60_000, max: 3, sweep: false, redisClient: sharedRedis, logger });

  const run = (lim) =>
    new Promise((resolve) => {
      const res = {
        headers: {},
        statusCode: null,
        body: null,
        setHeader(k, v) {
          this.headers[k] = v;
        },
        status(code) {
          this.statusCode = code;
          return this;
        },
        json(payload) {
          this.body = payload;
          return this;
        },
      };
      let settled = false;
      const done = (value) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      lim.middleware({ user: { tenant_id: 6 }, ip: "10.0.0.2" }, res, () => done({ res, next: true }));
      // 429 path never calls next(): resolve on the next tick if needed.
      setTimeout(() => done({ res, next: false }), 30);
    });

  try {
    assert.equal(a.getBackend(), "redis");
    assert.equal(b.getBackend(), "redis");
    const first = await run(a);
    assert.equal(first.next, true);
    assert.equal(first.res.headers["X-RateLimit-Limit"], "3");
    assert.equal(first.res.headers["X-RateLimit-Remaining"], "2");
    // Instance B sees instance A's increment via the shared Redis store.
    const second = await run(b);
    assert.equal(second.next, true);
    assert.equal(second.res.headers["X-RateLimit-Remaining"], "1");
    const third = await run(a);
    assert.equal(third.next, true);
    assert.equal(third.res.headers["X-RateLimit-Remaining"], "0");
    // 4th request exceeds the shared quota of 3, even though only 2 hit A.
    const over = await run(b);
    assert.equal(over.next, false);
    assert.equal(over.res.statusCode, 429);
    assert.equal(over.res.body.code, "TENANT_RATE_LIMITED");
    assert.ok(Number(over.res.headers["Retry-After"]) > 0);
    assert.ok(sharedRedis.store.has("ratelimit:tenant:6"));
  } finally {
    await a.stop();
    await b.stop();
  }
});

test("limiter: Redis failure falls back to the in-memory check (no throw)", async () => {
  delete process.env.REDIS_URL;
  const failingClient = {
    async incr() {
      throw new Error("redis down");
    },
  };
  const limiter = createTenantRateLimiter({
    windowMs: 60_000,
    max: 2,
    sweep: false,
    redisClient: failingClient,
    logger: { warn() {}, log() {}, error() {} },
  });
  try {
    const result = await limiter.checkAsync("tenant:99");
    assert.equal(result.limited, false);
    assert.equal(result.count, 1);
    // The fallback used the local Map, so the next sync check sees it.
    assert.equal(limiter.check("tenant:99").count, 2);
  } finally {
    // Injected (not owned) clients must not be quit by stop().
    try {
      await limiter.stop();
    } catch {}
  }
});

// --- 4. backend/index.js guarded wiring (static) ------------------------------

test("backend/index.js: REDIS_URL wiring is guarded (no hard require, boots on fallback)", () => {
  const indexSource = fs.readFileSync(path.join(__dirname, "../../index.js"), "utf8");

  // REDIS_URL gates the feature…
  assert.match(indexSource, /REDIS_URL/);
  // …the adapter is required lazily inside the try block, not at top level…
  assert.match(indexSource, /tryWireRedisAdapter/);
  assert.match(indexSource, /@socket\.io\/redis-adapter/);
  assert.match(indexSource, /require\("redis"\)/);
  // …and there is no top-level (column-0) require of the Redis packages that
  // would crash boot when the deps are missing.
  assert.doesNotMatch(indexSource, /^const .* require\("@socket\.io\/redis-adapter"\)/m);
  assert.doesNotMatch(indexSource, /^const .* require\("redis"\)/m);
  // The adapter is actually applied via io.adapter(...) …
  assert.match(indexSource, /\.adapter\(/);
  // …and failure logs a warning and falls back instead of exiting/crashing.
  assert.match(indexSource, /falling back to single-process adapter/);
  const wireBlock = indexSource.slice(indexSource.indexOf("tryWireRedisAdapter"));
  assert.doesNotMatch(wireBlock, /process\.exit/);
});

// --- 5. package.json + .env.example documentation ------------------------------

test("package.json + .env.example document the Redis deps and REDIS_URL", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "../../package.json"), "utf8"));
  assert.equal(pkg.dependencies.redis, "^6.3.1");
  assert.equal(pkg.dependencies["@socket.io/redis-adapter"], "^8.3.0");

  const envExample = fs.readFileSync(path.join(__dirname, "../../.env.example"), "utf8");
  assert.match(envExample, /REDIS_URL/);
  assert.match(envExample, /docker-compose snippet/);
  assert.match(envExample, /redis:7-alpine/);
});

// --- 6. Wave6 — auth middleware async + compose ops profile (static) --------

test("auth.middleware: awaits checkAsync with fallback (async-safe, Redis shared quota)", () => {
  const authSource = fs.readFileSync(
    path.join(__dirname, "../../src/middlewares/auth.middleware.js"),
    "utf8"
  );
  // isAuthenticated is async and awaits the async limiter check…
  assert.match(authSource, /isAuthenticated = async/);
  assert.match(authSource, /checkAsync/);
  // …instead of the old synchronous `check(keyFor(req))` call.
  assert.doesNotMatch(authSource, /defaultLimiter\.check\(defaultLimiter\.keyFor/);
  // Sync check remains only as the fallback when checkAsync is unavailable.
  assert.match(authSource, /typeof defaultLimiter\.checkAsync === "function"[\s\S]*await defaultLimiter\.checkAsync/);
  assert.match(authSource, /defaultLimiter\.check\(limiterKey\)/);
  // The limit is still enforced with the same 429 contract.
  assert.match(authSource, /TENANT_RATE_LIMITED/);
});

test("docker-compose.yml: redis service is ops-profile only and backend has REDIS_URL", () => {
  const composePath = path.join(__dirname, "../../../docker-compose.yml");
  const compose = fs.readFileSync(composePath, "utf8");
  assert.match(compose, /redis:/);
  assert.match(compose, /image:\s*redis:7-alpine/);
  assert.match(compose, /profiles:\s*\[\s*"ops"\s*\]/);
  // Backend passes REDIS_URL through with an empty default (single-instance
  // fallback when unset).
  assert.match(compose, /REDIS_URL:\s*\$\{REDIS_URL:-\}/);
  // Persistence volume for the ops redis service.
  assert.match(compose, /redis_data:/);
});
