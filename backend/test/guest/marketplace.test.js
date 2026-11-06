/**
 * Marketplace outbound integrations (backlog 8.6).
 *
 * The HONESTY CONTRACT: a provider API cannot be called without credentials,
 * so an unconfigured adapter must answer `NOT_CONFIGURED` — never a fabricated
 * success. The bounded retry decision is also verified here.
 */

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../../src/db/pool");
const marketplace = require("../../src/services/marketplace.service");

/** An integration row with no outbound credentials at all. */
const EMPTY_INTEGRATION = { id: 7, tenant_id: 2, provider: "zomato", settings: null };

test.beforeEach(() => {
  pool.setPool({
    query: async () => [],
    queryOne: async () => null,
  });
});

test("an integration without credentials is honestly NOT_CONFIGURED", async () => {
  const outcome = await marketplace.executeOutbound({
    tenantId: 2,
    integration: EMPTY_INTEGRATION,
    provider: "zomato",
    eventType: "catalogue_push",
    payload: { items: [] },
    skipQueue: true,
  });

  assert.equal(outcome.ok, false);
  assert.equal(outcome.status, "not_configured");
  assert.equal(outcome.code, "NOT_CONFIGURED");
  assert.match(outcome.message, /no credentials/);
  assert.equal(outcome.http_status, undefined, "no HTTP call was made");
  assert.equal(outcome.response, undefined, "no fabricated provider response");
});

test("every event type of an unconfigured provider answers NOT_CONFIGURED", async () => {
  for (const eventType of marketplace.EVENT_TYPES) {
    const outcome = await marketplace.executeOutbound({
      tenantId: 2,
      integration: EMPTY_INTEGRATION,
      provider: "swiggy",
      eventType,
      payload: {},
      skipQueue: true,
    });
    assert.equal(outcome.code, "NOT_CONFIGURED", eventType);
  }
});

test("notConfigured() is the canonical honest answer", () => {
  const answer = marketplace.notConfigured("glovo", "order_status");
  assert.equal(answer.ok, false);
  assert.equal(answer.status, "not_configured");
  assert.equal(answer.code, "NOT_CONFIGURED");
  assert.match(answer.message, /glovo/);
});

test("credentials are not considered present without base_url and api_key", () => {
  assert.equal(marketplace.readOutboundCredentials({ settings: null }), null);
  assert.equal(
    marketplace.readOutboundCredentials({ settings: JSON.stringify({ outbound: {} }) }),
    null
  );
  assert.equal(
    marketplace.readOutboundCredentials({
      settings: JSON.stringify({ outbound: { base_url: "https://api.example.com" } }),
    }),
    null
  );
  assert.equal(
    marketplace.readOutboundCredentials({
      settings: JSON.stringify({ outbound: { api_key: "k" } }),
    }),
    null
  );

  const full = marketplace.readOutboundCredentials({
    settings: JSON.stringify({
      outbound: { base_url: "https://api.example.com", api_key: "partner-1" },
    }),
  });
  assert.equal(full.base_url, "https://api.example.com");
  assert.equal(full.api_key, "partner-1");
});

test("the retry decision is bounded (pending until the budget, then dead)", () => {
  const maxAttempts = marketplace.RETRY.MAX_ATTEMPTS;

  for (let attempts = 0; attempts < maxAttempts - 1; attempts += 1) {
    const decision = marketplace.decideRetry(attempts, maxAttempts);
    assert.equal(decision.retry, true, `attempt ${attempts} must be retried`);
    assert.equal(decision.status, "pending");
  }

  const final = marketplace.decideRetry(maxAttempts - 1, maxAttempts);
  assert.equal(final.retry, false, "the last attempt is not retried");
  assert.equal(final.status, "dead");

  const over = marketplace.decideRetry(maxAttempts, maxAttempts);
  assert.equal(over.retry, false);
  assert.equal(over.status, "dead");
});

test("the retry backoff schedule grows monotonically", () => {
  const backoff = marketplace.RETRY.BACKOFF_MS;
  for (let i = 1; i < backoff.length; i += 1) {
    assert.ok(backoff[i] > backoff[i - 1], `backoff ${i} is larger than ${i - 1}`);
  }
  assert.equal(backoff.length, marketplace.RETRY.MAX_ATTEMPTS);
});

test("only the five integrated providers are routable", () => {
  assert.deepEqual([...marketplace.PROVIDERS].sort(), [
    "deliveroo",
    "glovo",
    "swiggy",
    "uber_eats",
    "zomato",
  ]);
});

test("every provider has a complete adapter", () => {
  for (const provider of marketplace.PROVIDERS) {
    const adapter = marketplace.getAdapter(provider);
    assert.equal(typeof adapter.execute, "function", `${provider}.execute`);
    assert.equal(
      typeof adapter.buildCataloguePayload,
      "function",
      `${provider}.buildCataloguePayload`
    );
    assert.equal(
      typeof adapter.mapOutboundStatus,
      "function",
      `${provider}.mapOutboundStatus`
    );
  }
});

test("an unknown provider or event type is rejected, not silently pushed", async () => {
  await assert.rejects(
    () =>
      marketplace.executeOutbound({
        tenantId: 2,
        integration: EMPTY_INTEGRATION,
        provider: "just_eat",
        eventType: "catalogue_push",
        payload: {},
      }),
    /INVALID_PROVIDER/
  );

  await assert.rejects(
    () =>
      marketplace.executeOutbound({
        tenantId: 2,
        integration: EMPTY_INTEGRATION,
        provider: "zomato",
        eventType: "magic_upload",
        payload: {},
      }),
    /INVALID_EVENT_TYPE/
  );
});
