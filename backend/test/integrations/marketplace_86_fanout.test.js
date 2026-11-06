/**
 * FEA-05 (86): marking an item out of stock pauses it on every connected
 * channel within 1 minute — fan-out attempts immediately, failures enqueue.
 * Uses fake pools / fake senders only — no live MySQL, no provider credentials.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../../src/db/pool");
const marketplace = require("../../src/services/marketplace.service");

function installFakePool({ integrations = [], updated = [] } = {}) {
  const calls = [];
  const handler = async (sql, params = []) => {
    calls.push({ sql, params });
    if (/SELECT.*FROM menu_items/i.test(sql) && /WHERE id = /i.test(sql)) {
      return [{ id: Number(params[0]), is_enabled: 1 }];
    }
    if (/FROM aggregator_integrations/i.test(sql)) return integrations;
    if (/UPDATE menu_items/i.test(sql)) {
      updated.push(params);
      return [];
    }
    if (/INSERT INTO marketplace_outbound_events/i.test(sql)) return [{ insertId: 999 }];
    if (/INSERT INTO marketplace_outbound_queue/i.test(sql)) return [{ insertId: 1 }];
    return [];
  };
  pool.setPool({
    query: handler,
    queryOne: handler,
    withTransaction: async (fn) => fn({ query: async () => [[]] }),
  });
  return calls;
}

test("fan-out calls EVERY integration (fake provider)", async () => {
  const integrations = [
    { id: 11, provider: "zomato", is_enabled: 1 },
    { id: 12, provider: "swiggy", is_enabled: 1 },
    { id: 13, provider: "glovo", is_enabled: 1 },
  ];
  installFakePool({ integrations });
  const sent = [];
  const result = await marketplace.markItemOutOfStockDB(2, 555, {
    sender: async (tenantId, integrationId, payload) => {
      sent.push({ tenantId, integrationId, payload });
      return { ok: true, status: "ok" };
    },
  });

  assert.equal(result.menu_item_id, 555);
  assert.equal(result.is_available, false);
  assert.equal(sent.length, 3, "every integration must be attempted immediately");
  assert.deepEqual(sent.map((s) => s.integrationId).sort(), [11, 12, 13]);
  for (const s of sent) assert.equal(s.payload.is_available, false);
  assert.equal(result.fanned_out, 3);
  assert.equal(result.pushes.length, 3);
});

test("the local item is flipped to is_enabled=0 (visibility path)", async () => {
  const integrations = [{ id: 11, provider: "zomato", is_enabled: 1 }];
  const updated = [];
  installFakePool({ integrations, updated });
  await marketplace.markItemOutOfStockDB(2, 42, {
    sender: async () => ({ ok: true, status: "ok" }),
  });
  assert.ok(updated.length, "menu_items UPDATE must run");
  assert.equal(Number(updated[0][0]), 0, "first param is is_enabled=0");
  assert.equal(Number(updated[0][2]), 42);
});

test("a disabled integration is skipped", async () => {
  const integrations = [
    { id: 11, provider: "zomato", is_enabled: 1 },
    { id: 99, provider: "glovo", is_enabled: 0 },
  ];
  installFakePool({ integrations });
  const sent = [];
  await marketplace.markItemOutOfStockDB(2, 7, {
    sender: async (t, id) => {
      sent.push(id);
      return { ok: true, status: "ok" };
    },
  });
  assert.deepEqual(sent, [11]);
});

test("an unconfigured provider honestly reports not_configured (no fabricated success)", async () => {
  const outcome = await marketplace.executeOutbound({
    tenantId: 2,
    integration: { id: 7, tenant_id: 2, provider: "zomato", settings: null },
    provider: "zomato",
    eventType: "availability_push",
    payload: { menu_item_id: 1, is_available: false },
    skipQueue: true,
  });
  assert.equal(outcome.status, "not_configured");
  assert.equal(outcome.code, "NOT_CONFIGURED");
});

test("queue is the retry contract: failed pushes enqueue instead of waiting for a tick", async () => {
  // enqueueRetry inserts a pending row with a near-term next_attempt_at.
  const calls = [];
  pool.setPool({
    query: async (sql, params = []) => {
      calls.push({ sql, params });
      return [{ insertId: 5 }];
    },
    queryOne: async () => null,
    withTransaction: async (fn) => fn({ query: async () => [[]] }),
  });
  await marketplace.enqueueRetry({
    tenantId: 2,
    integrationId: 11,
    provider: "zomato",
    eventType: "availability_push",
    payload: { menu_item_id: 1, is_available: false },
    errorMessage: "PROVIDER_CALL_FAILED",
  });
  assert.ok(calls.some((c) => /INSERT INTO marketplace_outbound_queue/i.test(c.sql)));
  // The retry policy stays bounded.
  const d = marketplace.decideRetry(0);
  assert.equal(d.status, "pending");
});
