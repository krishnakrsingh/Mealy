/**
 * Idempotency of the guest mutations.
 *
 * Every retryable guest endpoint (place order, call waiter, hold, checkout)
 * goes through `runIdempotent`, so a retried request must never create a
 * second order / second notification / second payment.
 */

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const { runIdempotent } = require("../../src/services/guest_order.service");

/**
 * In-memory implementation of the idempotency store contract.
 */
function createMemoryStore() {
  const entries = new Map();
  const keyOf = (tenantId, scope, key) => `${tenantId}:${scope}:${key}`;

  return {
    entries,
    async claim(tenantId, scope, key) {
      const id = keyOf(tenantId, scope, key);
      if (!entries.has(id)) {
        entries.set(id, { state: "claimed", body: null });
        return { state: "claimed" };
      }
      const entry = entries.get(id);
      if (entry.state === "completed") {
        return { state: "completed", body: entry.body, statusCode: 200 };
      }
      return { state: "in_progress" };
    },
    async complete(tenantId, scope, key, { body } = {}) {
      entries.set(keyOf(tenantId, scope, key), { state: "completed", body });
    },
    async release(tenantId, scope, key) {
      entries.delete(keyOf(tenantId, scope, key));
    },
  };
}

test("the same idempotency key executes the handler only once", async () => {
  const store = createMemoryStore();
  let calls = 0;

  const handler = async () => {
    calls += 1;
    return { order_id: 42 };
  };

  const first = await runIdempotent(1, "guest.order", "key-1", handler, { store });
  const second = await runIdempotent(1, "guest.order", "key-1", handler, { store });

  assert.equal(calls, 1, "the handler must run once");
  assert.equal(first.replayed, false);
  assert.equal(second.replayed, true);
  assert.deepEqual(second.result, { order_id: 42 });
});

test("a different idempotency key creates a new order", async () => {
  const store = createMemoryStore();
  let calls = 0;

  const handler = async () => {
    calls += 1;
    return { order_id: calls };
  };

  await runIdempotent(1, "guest.order", "key-a", handler, { store });
  await runIdempotent(1, "guest.order", "key-b", handler, { store });

  assert.equal(calls, 2);
});

test("the idempotency key is scoped per tenant", async () => {
  const store = createMemoryStore();
  let calls = 0;

  const handler = async () => {
    calls += 1;
    return { order_id: calls };
  };

  await runIdempotent(1, "guest.order", "shared-key", handler, { store });
  await runIdempotent(2, "guest.order", "shared-key", handler, { store });

  assert.equal(calls, 2, "two tenants may use the same key");
});

test("a failing request releases the key so it can be retried", async () => {
  const store = createMemoryStore();
  let calls = 0;

  const handler = async () => {
    calls += 1;
    if (calls === 1) throw new Error("boom");
    return { order_id: 7 };
  };

  await assert.rejects(
    () => runIdempotent(1, "guest.order", "key-retry", handler, { store }),
    /boom/
  );

  const retry = await runIdempotent(1, "guest.order", "key-retry", handler, { store });

  assert.equal(calls, 2);
  assert.equal(retry.replayed, false);
  assert.deepEqual(retry.result, { order_id: 7 });
});

test("a concurrent identical request is rejected instead of duplicated", async () => {
  const store = createMemoryStore();

  // Simulate a request that is still in flight.
  await store.claim(1, "guest.order", "key-busy");

  await assert.rejects(
    () => runIdempotent(1, "guest.order", "key-busy", async () => ({ order_id: 1 }), { store }),
    (error) => error.code === "REQUEST_IN_PROGRESS" && error.status === 409
  );
});

test("without a key the handler always runs", async () => {
  const store = createMemoryStore();
  let calls = 0;

  const handler = async () => {
    calls += 1;
    return { order_id: calls };
  };

  await runIdempotent(1, "guest.order", null, handler, { store });
  await runIdempotent(1, "guest.order", "", handler, { store });

  assert.equal(calls, 2);
});

test("the idempotency key is trimmed and length limited", async () => {
  const store = createMemoryStore();
  let calls = 0;

  const handler = async () => {
    calls += 1;
    return { order_id: calls };
  };

  const longKey = `  ${"x".repeat(500)}  `;
  await runIdempotent(1, "guest.order", longKey, handler, { store });
  await runIdempotent(1, "guest.order", longKey.trim().slice(0, 191), handler, { store });

  assert.equal(calls, 1, "an over long key is normalised before it is stored");
});
