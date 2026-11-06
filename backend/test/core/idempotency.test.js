/**
 * Unit tests for the idempotency service.
 *
 * Pure logic only — the store is an in-memory double, no database involved.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  withIdempotency,
  createIdempotencyService,
  createMemoryIdempotencyStore,
  normalizeKey,
  hashBody,
  parseStoredBody,
  isExpired,
  hasStoredResponse,
  DEFAULT_TTL_MS,
  MAX_KEY_LENGTH,
} = require("../../src/services/idempotency.service");

/** Build a service over an in-memory store with a controllable clock. */
function makeService(options = {}) {
  let clock = options.clock ?? 1_700_000_000_000;
  const store = createMemoryIdempotencyStore({ now: () => clock });
  const service = createIdempotencyService({
    store,
    now: () => clock,
    ttlMs: options.ttlMs ?? 1000,
  });
  return {
    service,
    store,
    advance: (ms) => {
      clock += ms;
    },
  };
}

test("normalizeKey trims, truncates and rejects empty keys", () => {
  assert.equal(normalizeKey("  abc  "), "abc");
  assert.equal(normalizeKey(null), "");
  assert.equal(normalizeKey(undefined), "");
  assert.equal(normalizeKey("   "), "");
  assert.equal(normalizeKey("x".repeat(400)).length, MAX_KEY_LENGTH);
});

test("hashBody is deterministic and null-safe", () => {
  assert.equal(hashBody(null), null);
  assert.equal(hashBody(undefined), null);
  assert.equal(hashBody({ a: 1 }), hashBody({ a: 1 }));
  assert.notEqual(hashBody({ a: 1 }), hashBody({ a: 2 }));
});

test("parseStoredBody handles objects, JSON strings and garbage", () => {
  assert.deepEqual(parseStoredBody({ a: 1 }), { a: 1 });
  assert.deepEqual(parseStoredBody('{"a":1}'), { a: 1 });
  assert.equal(parseStoredBody("not json"), "not json");
  assert.equal(parseStoredBody(null), null);
});

test("isExpired and hasStoredResponse describe a record", () => {
  const now = 1_700_000_000_000;
  assert.equal(isExpired(null, now), true);
  assert.equal(isExpired({ expires_at: new Date(now + 1000).toISOString() }, now), false);
  assert.equal(isExpired({ expires_at: new Date(now - 1000).toISOString() }, now), true);
  assert.equal(isExpired({ expires_at: null }, now), false);

  assert.equal(hasStoredResponse(null), false);
  assert.equal(hasStoredResponse({ status_code: null }), false);
  assert.equal(hasStoredResponse({ status_code: 200 }), true);
});

test("the handler runs once and the response is stored", async () => {
  const { service } = makeService();
  let calls = 0;

  const result = await service.run(7, "outlet.create", "key-1", async () => {
    calls += 1;
    return { statusCode: 201, body: { id: 42, name: "Main Outlet" } };
  });

  assert.equal(calls, 1);
  assert.equal(result.statusCode, 201);
  assert.equal(result.replayed, false);
  assert.deepEqual(result.body, { id: 42, name: "Main Outlet" });
});

test("a replay returns the stored response without running the handler again", async () => {
  const { service } = makeService();
  let calls = 0;

  const handler = async () => {
    calls += 1;
    return { statusCode: 201, body: { id: 42 } };
  };

  const first = await service.run(7, "outlet.create", "key-1", handler);
  const second = await service.run(7, "outlet.create", "key-1", handler);

  assert.equal(calls, 1);
  assert.equal(first.replayed, false);
  assert.equal(second.replayed, true);
  assert.equal(second.statusCode, 201);
  assert.deepEqual(second.body, { id: 42 });
});

test("the same key in a different scope or tenant is a different operation", async () => {
  const { service } = makeService();
  let calls = 0;
  const handler = async () => {
    calls += 1;
    return { statusCode: 200, body: { calls } };
  };

  await service.run(1, "outlet.create", "shared", handler);
  await service.run(1, "role.create", "shared", handler);
  await service.run(2, "outlet.create", "shared", handler);

  assert.equal(calls, 3);
});

test("a concurrent request with the same key is rejected", async () => {
  const { service } = makeService();

  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });

  const first = service.run(1, "outlet.create", "key-1", async () => {
    await gate;
    return { statusCode: 201, body: { id: 1 } };
  });

  await assert.rejects(
    () =>
      service.run(1, "outlet.create", "key-1", async () => ({
        statusCode: 201,
        body: { id: 2 },
      })),
    (error) => {
      assert.equal(error.status, 409);
      assert.equal(error.code, "IDEMPOTENCY_IN_PROGRESS");
      return true;
    }
  );

  release();
  const result = await first;
  assert.equal(result.replayed, false);
  assert.deepEqual(result.body, { id: 1 });
});

test("a failed handler releases the claim so the caller can retry", async () => {
  const { service } = makeService();
  let calls = 0;

  await assert.rejects(
    () =>
      service.run(1, "outlet.create", "key-1", async () => {
        calls += 1;
        throw new Error("boom");
      }),
    /boom/
  );

  const retry = await service.run(1, "outlet.create", "key-1", async () => {
    calls += 1;
    return { statusCode: 201, body: { id: 3 } };
  });

  assert.equal(calls, 2);
  assert.equal(retry.replayed, false);
  assert.deepEqual(retry.body, { id: 3 });
});

test("an expired record is executed again", async () => {
  const { service, advance } = makeService({ ttlMs: 1000 });
  let calls = 0;

  const handler = async () => {
    calls += 1;
    return { statusCode: 200, body: { calls } };
  };

  await service.run(1, "outlet.create", "key-1", handler);
  advance(2000);
  const second = await service.run(1, "outlet.create", "key-1", handler);

  assert.equal(calls, 2);
  assert.equal(second.replayed, false);
  assert.deepEqual(second.body, { calls: 2 });
});

test("without a key the handler simply runs", async () => {
  const { service } = makeService();
  let calls = 0;

  const result = await service.run(1, "outlet.create", "", async () => {
    calls += 1;
    return { statusCode: 200, body: { ok: true } };
  });

  assert.equal(calls, 1);
  assert.equal(result.replayed, false);
  assert.deepEqual(result.body, { ok: true });
});

test("withIdempotency accepts an injected service", async () => {
  const { service } = makeService();
  let calls = 0;

  const handler = async () => {
    calls += 1;
    return { statusCode: 200, body: { calls } };
  };

  await withIdempotency(1, "role.create", "key-1", handler, { service });
  const replay = await withIdempotency(1, "role.create", "key-1", handler, { service });

  assert.equal(calls, 1);
  assert.equal(replay.replayed, true);
});

test("the default TTL is 24 hours", () => {
  assert.equal(DEFAULT_TTL_MS, 24 * 60 * 60 * 1000);
});
