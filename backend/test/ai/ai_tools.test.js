/**
 * The read-only tool registry.
 *
 * Every tool must be a pure function of `(ctx, args)` and every statement it
 * runs must be tenant scoped.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

// The pool is created when the service is required — a DATABASE_URL has to be
// in the environment first. No connection is ever opened.
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const tools = require("../../src/services/ai_tools.service");

const TENANT = 3;

/**
 * A fake database that answers every statement with an empty list.
 */
function fakeDb(rows = []) {
  const calls = [];
  return {
    calls,
    query: async (sql, params) => {
      calls.push({ sql: String(sql), params });
      return rows;
    },
    queryOne: async (sql, params) => {
      calls.push({ sql: String(sql), params });
      return rows.length ? rows[0] : null;
    },
  };
}

test("the registry holds more than forty read-only tools", () => {
  assert.ok(tools.TOOLS.length >= 40, `expected 40+ tools, found ${tools.TOOLS.length}`);
});

test("every tool has a unique name, a description and a parameter schema", () => {
  const names = new Set();
  for (const tool of tools.TOOLS) {
    assert.match(tool.name, /^[a-z][a-z0-9_]*$/);
    assert.ok(!names.has(tool.name), `duplicate tool name ${tool.name}`);
    names.add(tool.name);
    assert.equal(typeof tool.description, "string");
    assert.ok(tool.description.length > 10, `${tool.name} needs a description`);
    assert.equal(tool.parameters.type, "object");
    assert.equal(typeof tool.parameters.properties, "object");
    assert.equal(typeof tool.handler, "function");
  }
});

test("every tool definition is serialisable for the provider", () => {
  const definitions = tools.toToolDefinitions();
  assert.equal(definitions.length, tools.TOOLS.length);
  for (const definition of definitions) {
    assert.equal(definition.type, "function");
    assert.equal(typeof definition.function.name, "string");
    assert.doesNotThrow(() => JSON.stringify(definition));
  }
});

test("an unknown tool is reported instead of throwing", async () => {
  const result = await tools.runTool("nope", { tenantId: TENANT }, {});
  assert.equal(result.ok, false);
  assert.match(result.error, /Unknown tool/);
});

test("a tool returns structured data", async () => {
  const db = fakeDb([
    {
      invoice_count: 4,
      net_sales: 1000,
      tax_total: 180,
      service_charge_total: 100,
      revenue: 1280,
      average_order_value: 320,
    },
  ]);

  const result = await tools.runTool(
    "sales_totals",
    { tenantId: TENANT, db },
    { type: "today" }
  );

  assert.equal(result.ok, true);
  assert.equal(result.data.revenue, 1280);
  assert.equal(result.data.invoice_count, 4);
  assert.equal(result.data.period.type, "today");
});

test("every statement of a tool filters on the tenant", async () => {
  const db = fakeDb([]);
  await tools.runTool("sales_totals", { tenantId: TENANT, db }, { type: "today" });

  assert.ok(db.calls.length > 0);
  for (const call of db.calls) {
    assert.match(call.sql, /tenant_id/i, `statement without a tenant filter: ${call.sql}`);
    assert.ok(!/`[^"]*\$\{/.test(call.sql), "no SQL interpolation of user input");
  }
  assert.equal(db.calls[0].params[0], TENANT);
});

test("a tool never writes", async () => {
  const db = fakeDb([]);
  for (const tool of tools.TOOLS) {
    await tools.runTool(tool.name, { tenantId: TENANT, db }, {});
  }
  for (const call of db.calls) {
    assert.ok(
      !/^\s*(INSERT|UPDATE|DELETE|REPLACE)/i.test(call.sql),
      `a tool must be read-only: ${call.sql}`
    );
  }
});

test("the date window builds literal fragments and bound parameters", () => {
  const today = tools.dateFragments("i.created_at", "today");
  assert.deepEqual(today.fragments, ["DATE(i.created_at) = CURDATE()"]);
  assert.deepEqual(today.params, []);

  const custom = tools.dateFragments("i.created_at", "custom", "2026-01-01", "2026-01-31");
  assert.equal(custom.fragments.length, 2);
  assert.deepEqual(custom.params, ["2026-01-01", "2026-01-31"]);

  const all = tools.dateFragments("i.created_at", "all");
  assert.deepEqual(all.fragments, []);
});

test("the arguments are clamped", () => {
  const normalised = tools.normaliseArgs({ type: "nonsense", limit: 5000 });
  assert.equal(normalised.type, "today");
  assert.equal(normalised.limit, 100);
});
