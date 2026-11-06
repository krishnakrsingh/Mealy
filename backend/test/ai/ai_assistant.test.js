/**
 * The assistant and its no-fabrication guarantee.
 *
 * The assistant must never state a number that did not come out of a tool
 * result. The validator is the piece that enforces it.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { fakeFetch, withStub, clearAiEnv } = require("./_helpers");

const assistant = require("../../src/services/ai_assistant.service");

const TENANT = 11;

/* -------------------------------------------------------------------------- */
/* The validator                                                               */
/* -------------------------------------------------------------------------- */

test("figures are extracted from a text", () => {
  const figures = assistant.extractFigures("Revenue was 12,450.75 and 3 orders were paid at 99/-.");
  const values = figures.map((figure) => figure.value);
  assert.ok(values.includes(12450.75));
  assert.ok(values.includes(3));
  assert.ok(values.includes(99));
});

test("a figure that comes from a tool result is grounded", () => {
  const toolResults = [{ tool: "sales_totals", data: { revenue: 45210.5, invoice_count: 37 } }];
  const answer = "The revenue was 45210.5 over 37 invoices.";

  const validation = assistant.validateAnswerFigures(answer, toolResults);

  assert.equal(validation.ok, true);
  assert.deepEqual(validation.violations, []);
  assert.equal(validation.sanitizedAnswer, answer);
});

test("a figure that no tool returned is a violation", () => {
  const toolResults = [{ tool: "sales_totals", data: { revenue: 45210.5, invoice_count: 37 } }];
  const answer = "The revenue was 45210.5 and the profit was 999999.";

  const validation = assistant.validateAnswerFigures(answer, toolResults);

  assert.equal(validation.ok, false);
  assert.equal(validation.violations.length, 1);
  assert.equal(validation.violations[0].value, 999999);
  assert.ok(!validation.sanitizedAnswer.includes("999999"));
  assert.ok(validation.sanitizedAnswer.includes(assistant.UNVERIFIED_PLACEHOLDER));
});

test("a rounded figure is still grounded", () => {
  const toolResults = [{ tool: "sales_totals", data: { revenue: 1234.56 } }];
  const validation = assistant.validateAnswerFigures("Revenue was 1,235.", toolResults);
  assert.equal(validation.ok, true);
});

test("the numbers of the question are allowed", () => {
  const toolResults = [{ tool: "top_selling_items", data: { rows: [{ item: "Paneer Tikka", revenue: 500 }] } }];
  const validation = assistant.validateAnswerFigures("Paneer Tikka is the top seller with 500 revenue.", toolResults, {
    allowedNumbers: [1],
  });
  assert.equal(validation.ok, true);
});

test("a figure inside a tool result string counts as grounded", () => {
  const toolResults = [{ tool: "menu_item_price", data: { last_sold_at: "2026-10-22 18:30:00", price: 250 } }];
  const validation = assistant.validateAnswerFigures("It was last sold on 2026-10-22 at 250.", toolResults);
  assert.equal(validation.ok, true);
});

/* -------------------------------------------------------------------------- */
/* The assistant                                                               */
/* -------------------------------------------------------------------------- */

test("without a configured key the assistant refuses instead of answering", async () => {
  clearAiEnv();
  await withStub({ rules: [{ match: "FROM tenants", rows: [{ ai_enabled: 1 }] }] }, async () => {
    await assert.rejects(
      () =>
        assistant.runAssistant({
          tenantId: TENANT,
          username: "chef",
          question: "What was the revenue today?",
        }),
      (error) => {
        assert.equal(error.code, "AI_NOT_CONFIGURED");
        return true;
      }
    );
  });
});

test("the assistant answers with the figures of the tools and cites them", async () => {
  process.env.AI_PROVIDER_API_KEY = "test-key";
  await withStub(
    { rules: [{ match: "FROM tenants", rows: [{ ai_enabled: 1 }] }] },
    async (stub) => {
      // The model asks for a tool first, then it answers.
      let call = 0;
      const fetchImpl = async () => {
        call += 1;
        const message =
          call === 1
            ? {
                role: "assistant",
                content: "",
                tool_calls: [
                  {
                    id: "call-1",
                    type: "function",
                    function: { name: "sales_totals", arguments: '{"type":"today"}' },
                  },
                ],
              }
            : { role: "assistant", content: "The revenue was 1280 over 12 invoices." };

        const body = {
          model: "test-model",
          choices: [{ message }],
          usage: { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 },
        };
        return {
          ok: true,
          status: 200,
          json: async () => body,
          text: async () => JSON.stringify(body),
        };
      };

      // The stub answers the sales_totals query with a fixed row.
      stub.setRules([
        { match: "FROM tenants", rows: [{ ai_enabled: 1 }] },
        { match: "INSERT INTO ai_conversations", rows: [{ id: 42 }] },
        {
          match: "FROM invoices i",
          rows: [
            {
              invoice_count: 12,
              net_sales: 1000,
              tax_total: 180,
              service_charge_total: 100,
              revenue: 1280,
              average_order_value: 106.67,
            },
          ],
        },
      ]);

      const result = await assistant.runAssistant({
        tenantId: TENANT,
        username: "chef",
        question: "What was the revenue today?",
        db: {
          query: async (sql, params) => {
            stub.calls.push({ sql: String(sql), params });
            if (sql.includes("FROM invoices i")) {
              return [
                {
                  invoice_count: 12,
                  net_sales: 1000,
                  tax_total: 180,
                  service_charge_total: 100,
                  revenue: 1280,
                  average_order_value: 106.67,
                },
              ];
            }
            return [];
          },
          queryOne: async (sql, params) => {
            const rows = await stub.query(sql, params);
            return rows.length ? rows[0] : null;
          },
        },
        fetchImpl,
      });

      assert.equal(result.verified, true);
      assert.deepEqual(result.violations, []);
      assert.equal(result.toolsUsed.length, 1);
      assert.equal(result.toolsUsed[0].tool, "sales_totals");
      assert.equal(result.answer, "The revenue was 1280 over 12 invoices.");
      assert.ok(result.conversationId, "the conversation must be persisted");
    }
  );
  clearAiEnv();
});

test("an answer with an untraceable figure is re-asked and then sanitised", async () => {
  process.env.AI_PROVIDER_API_KEY = "test-key";
  await withStub(
    { rules: [{ match: "FROM tenants", rows: [{ ai_enabled: 1 }] }] },
    async (stub) => {
      let call = 0;
      const fetchImpl = async () => {
        call += 1;
        const body = {
          model: "test-model",
          choices: [
            {
              message: {
                role: "assistant",
                content:
                  call === 1
                    ? "The revenue was 1280."
                    : "The revenue was 1280 and the tip was 777777.",
              },
            },
          ],
          usage: { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 },
        };
        return {
          ok: true,
          status: 200,
          json: async () => body,
          text: async () => JSON.stringify(body),
        };
      };

      const result = await assistant.runAssistant({
        tenantId: TENANT,
        username: "chef",
        question: "What was the revenue today?",
        db: {
          query: async (sql, params) => {
            stub.calls.push({ sql: String(sql), params });
            if (sql.includes("FROM invoices i")) {
              return [{ invoice_count: 12, net_sales: 1000, tax_total: 180, service_charge_total: 100, revenue: 1280, average_order_value: 106.67 }];
            }
            return [];
          },
          queryOne: async (sql, params) => {
            const rows = await stub.query(sql, params);
            return rows.length ? rows[0] : null;
          },
        },
        fetchImpl,
      });

      assert.equal(result.verified, false);
      assert.ok(result.violations.some((violation) => violation.value === 777777));
      assert.ok(!result.answer.includes("777777"));
      assert.ok(result.answer.includes(assistant.UNVERIFIED_PLACEHOLDER));
      assert.equal(call, 2, "the assistant must re-ask once");
    }
  );
  clearAiEnv();
});
