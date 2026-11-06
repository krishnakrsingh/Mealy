/**
 * The AI provider.
 *
 * The most important guarantee of this module: WITHOUT a configured key it
 * fails with a clear "not configured" error. It never answers.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { fakeFetch, withStub, clearAiEnv } = require("./_helpers");

const provider = require("../../src/services/ai_provider.service");

const TENANT = 7;

test.beforeEach(() => {
  clearAiEnv();
});

test.afterEach(() => {
  clearAiEnv();
});

test("without a key the provider is not configured", async () => {
  await withStub({}, async () => {
    assert.equal(await provider.isConfigured(TENANT), false);
  });
});

test("without a key assertConfigured fails with a clear 'not configured' error", async () => {
  await withStub({}, async () => {
    await assert.rejects(
      () => provider.assertConfigured(TENANT),
      (error) => {
        assert.equal(error.code, "AI_NOT_CONFIGURED");
        assert.match(error.message, /not configured/i);
        return true;
      }
    );
  });
});

test("without a key the health check says 'not configured' instead of pretending", async () => {
  await withStub({}, async () => {
    const health = await provider.healthCheck(TENANT);
    assert.equal(health.ok, false);
    assert.equal(health.status, "not_configured");
    assert.match(health.message, /not configured/i);
  });
});

test("the health check reports a reachable provider", async () => {
  process.env.AI_PROVIDER_API_KEY = "test-key";
  await withStub({}, async () => {
    const fetchImpl = fakeFetch({ content: "ok" });
    const health = await provider.healthCheck(TENANT, "reporting", fetchImpl);
    assert.equal(health.ok, true);
    assert.equal(health.status, "healthy");
    assert.ok(typeof health.latencyMs === "number");
  });
});

test("a tenant that did not opt in is refused", async () => {
  process.env.AI_PROVIDER_API_KEY = "test-key";
  await withStub({ rules: [{ match: "FROM tenants", rows: [{ ai_enabled: 0 }] }] }, async () => {
    await assert.rejects(
      () => provider.assertTenantEnabled(TENANT),
      (error) => {
        assert.equal(error.code, "AI_DISABLED");
        return true;
      }
    );
  });
});

test("the daily quota refuses the call when it is exhausted", async () => {
  process.env.AI_PROVIDER_API_KEY = "test-key";
  await withStub(
    {
      rules: [
        { match: "FROM tenants", rows: [{ ai_enabled: 1 }] },
        {
          match: "FROM ai_tenant_settings",
          rows: [
            {
              tenant_id: TENANT,
              daily_call_limit: 5,
              daily_token_limit: 0,
              monthly_call_limit: 0,
              monthly_token_limit: 0,
            },
          ],
        },
        { match: "FROM ai_usage_daily", rows: [{ calls: 5, tokens: 0, failed_calls: 0 }] },
      ],
    },
    async () => {
      await assert.rejects(
        () => provider.assertQuota(TENANT),
        (error) => {
          assert.equal(error.code, "AI_DAILY_LIMIT");
          assert.match(error.message, /daily/i);
          return true;
        }
      );
    }
  );
});

test("every call is metered: prompt hash, model, tokens, duration and tenant", async () => {
  process.env.AI_PROVIDER_API_KEY = "test-key";
  await withStub(
    { rules: [{ match: "FROM tenants", rows: [{ ai_enabled: 1 }] }] },
    async (stub) => {
      const fetchImpl = fakeFetch({ content: "hello", model: "gpt-test" });
      const result = await provider.chat({
        tenantId: TENANT,
        task: "reporting",
        username: "chef",
        messages: [{ role: "user", content: "hello" }],
        fetchImpl,
      });

      assert.equal(result.content, "hello");
      assert.equal(result.usage.totalTokens, 18);
      assert.equal(result.model, "gpt-test");

      const usageInsert = stub.calls.find((call) => call.sql.includes("INSERT INTO ai_usage_log"));
      assert.ok(usageInsert, "the usage log must be written");
      const params = usageInsert.params;
      assert.equal(params[0], TENANT);
      assert.equal(params[1], "chef");
      assert.equal(params[2], "reporting"); // the profile
      assert.equal(params[3], "reporting"); // the task
      assert.equal(params[4], "gpt-test"); // the model
      assert.match(params[5], /^[a-f0-9]{64}$/); // the prompt hash
      assert.equal(params[8], 18); // total tokens
      assert.ok(typeof params[9] === "number"); // duration

      const daily = stub.calls.find((call) => call.sql.includes("INSERT INTO ai_usage_daily"));
      assert.ok(daily, "the daily counter must be updated");
      const monthly = stub.calls.find((call) => call.sql.includes("INSERT INTO ai_usage_monthly"));
      assert.ok(monthly, "the monthly counter must be updated");
    }
  );
});

test("a provider error is metered as a failure and never answered", async () => {
  process.env.AI_PROVIDER_API_KEY = "test-key";
  await withStub(
    { rules: [{ match: "FROM tenants", rows: [{ ai_enabled: 1 }] }] },
    async (stub) => {
      const fetchImpl = fakeFetch({ status: 500 });
      await assert.rejects(
        () =>
          provider.chat({
            tenantId: TENANT,
            messages: [{ role: "user", content: "hello" }],
            fetchImpl,
          }),
        (error) => {
          assert.equal(error.code, "AI_PROVIDER_ERROR");
          return true;
        }
      );

      const usageInsert = stub.calls.find((call) => call.sql.includes("INSERT INTO ai_usage_log"));
      assert.ok(usageInsert);
      assert.equal(usageInsert.params[10], "error");
    }
  );
});

test("the prompt hash never contains the prompt itself", async () => {
  const hash = provider.hashPrompt([{ role: "user", content: "secret question" }]);
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.ok(!hash.includes("secret"));
});

test("the JSON parser copes with a fenced answer", () => {
  const parsed = provider.parseJsonContent('```json\n{"items":[{"name":"Paneer"}]}\n```');
  assert.deepEqual(parsed, { items: [{ name: "Paneer" }] });
});
