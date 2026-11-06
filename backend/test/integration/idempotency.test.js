/**
 * Integration test: idempotent writes.
 *
 * The database-backed idempotency store is exercised through the production
 * pool seam, so the SQL it issues is inspected as well as its behaviour:
 * a replay must return the ORIGINAL response and must not run the handler a
 * second time.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

const { createDbStub, installStub, uninstallStub, BACKEND_ROOT } = require("./_db-stub");

const { createIdempotencyService } = require(path.join(
  BACKEND_ROOT,
  "src",
  "services",
  "idempotency.service.js"
));

let stub;

test.before(() => {
  stub = createDbStub();
  installStub(stub);
});

test.after(() => {
  uninstallStub();
});

test.beforeEach(() => {
  stub.reset();
});

/**
 * An idempotency store that behaves like MySQL: `INSERT IGNORE` succeeds once
 * per key, `UPDATE` stores the response, `SELECT` reads it back.
 */
function mysqlLikeStore() {
  const records = new Map();
  const keyOf = (tenantId, scope, key) => `${tenantId}::${scope}::${key}`;

  return {
    records,
    async claim(tenantId, scope, key, expiresAt) {
      const k = keyOf(tenantId, scope, key);
      if (records.has(k)) return false;
      records.set(k, {
        tenant_id: tenantId,
        scope,
        idempotency_key: key,
        status_code: null,
        response_body: null,
        response_hash: null,
        expires_at: expiresAt,
        created_at: new Date(),
      });
      return true;
    },
    async lookup(tenantId, scope, key) {
      return records.get(keyOf(tenantId, scope, key)) || null;
    },
    async complete(tenantId, scope, key, entry) {
      const record = records.get(keyOf(tenantId, scope, key));
      if (!record) return;
      record.status_code = entry.statusCode ?? 200;
      record.response_body = entry.body === undefined ? null : entry.body;
    },
    async release(tenantId, scope, key) {
      records.delete(keyOf(tenantId, scope, key));
    },
    async remove(tenantId, scope, key) {
      records.delete(keyOf(tenantId, scope, key));
    },
  };
}

test("a replay returns the original response and does not re-run the handler", async () => {
  const store = mysqlLikeStore();
  const service = createIdempotencyService({ store });

  let runs = 0;
  const handler = async () => {
    runs += 1;
    return { statusCode: 201, body: { id: 7 } };
  };

  const first = await service.run(11, "order.create", "key-1", handler);
  assert.equal(first.replayed, false);
  assert.equal(first.statusCode, 201);
  assert.deepEqual(first.body, { id: 7 });

  const second = await service.run(11, "order.create", "key-1", handler);
  assert.equal(second.replayed, true);
  assert.equal(second.statusCode, 201);
  assert.deepEqual(second.body, { id: 7 });

  assert.equal(runs, 1, "the handler must run exactly once");
});

test("the same key in another tenant is a different claim", async () => {
  const store = mysqlLikeStore();
  const service = createIdempotencyService({ store });

  let runs = 0;
  const handler = async () => {
    runs += 1;
    return { statusCode: 200, body: { tenant: "x" } };
  };

  await service.run(11, "order.create", "key-1", handler);
  await service.run(12, "order.create", "key-1", handler);

  assert.equal(runs, 2, "a different tenant must get its own claim");
});

test("a failed handler releases the claim so the caller can retry", async () => {
  const store = mysqlLikeStore();
  const service = createIdempotencyService({ store });

  let attempts = 0;
  const failing = async () => {
    attempts += 1;
    throw new Error("boom");
  };

  await assert.rejects(() => service.run(11, "order.create", "key-2", failing));
  assert.equal(store.records.size, 0, "the claim must be released");

  // The caller may retry with the same key.
  const ok = await service.run(11, "order.create", "key-2", async () => ({
    statusCode: 200,
    body: { ok: true },
  }));
  assert.equal(ok.replayed, false);
  assert.equal(attempts, 1);
});

test("without a key the handler simply runs", async () => {
  const store = mysqlLikeStore();
  const service = createIdempotencyService({ store });

  let runs = 0;
  const handler = async () => {
    runs += 1;
    return { statusCode: 200, body: {} };
  };

  await service.run(11, "order.create", "", handler);
  await service.run(11, "order.create", "", handler);
  assert.equal(runs, 2);
});

test("the database store is tenant scoped and parameterised", async () => {
  const { createDbIdempotencyStore } = require(path.join(
    BACKEND_ROOT,
    "src",
    "services",
    "idempotency.service.js"
  ));

  stub.setRules([
    // mysql2 returns an OkPacket (not a row array) for INSERT/UPDATE.
    { match: /INSERT IGNORE INTO idempotency_keys/i, rows: { affectedRows: 1 } },
    { match: /FROM idempotency_keys/i, rows: [] },
    { match: /UPDATE idempotency_keys/i, rows: { affectedRows: 1 } },
    { match: /DELETE FROM idempotency_keys/i, rows: { affectedRows: 1 } },
  ]);

  const store = createDbIdempotencyStore();

  const claimed = await store.claim(11, "order.create", "abc", new Date());
  assert.equal(claimed, true);

  const claim = stub.calls.find((c) => /INSERT IGNORE/i.test(c.sql));
  assert.ok(claim, "expected an INSERT IGNORE statement");
  assert.match(claim.sql, /VALUES \(\?, \?, \?, NOW\(\), \?\)/);
  assert.deepEqual(claim.params.slice(0, 3), [11, "order.create", "abc"]);

  await store.lookup(11, "order.create", "abc");
  const lookup = stub.calls.find((c) => /SELECT id, status_code/i.test(c.sql));
  assert.ok(lookup);
  assert.match(lookup.sql, /WHERE tenant_id = \? AND scope = \? AND idempotency_key = \?/);
  assert.deepEqual(lookup.params, [11, "order.create", "abc"]);

  await store.complete(11, "order.create", "abc", { body: { id: 1 }, statusCode: 201 });
  const update = stub.calls.find((c) => /UPDATE idempotency_keys/i.test(c.sql));
  assert.ok(update);
  assert.match(update.sql, /WHERE tenant_id = \? AND scope = \? AND idempotency_key = \?/);
});
