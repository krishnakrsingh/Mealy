/**
 * The natural-language report page.
 *
 * The question is matched to a report builder, the builder runs, and the
 * standard envelope (`summary[]`, `tables[]`, `charts[]`) is returned.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { fakeFetch, withStub, clearAiEnv } = require("./_helpers");

const reportService = require("../../src/services/ai_report.service");

const TENANT = 31;

/**
 * A report envelope like the one `reports.service.js` builds.
 */
const ENVELOPE = {
  reportId: "sales-summary",
  title: "Sales Summary",
  currency: "INR",
  store: { name: "RestroPro" },
  dateRange: { type: "today" },
  summary: [
    { label: "Orders", value: 12, type: "number" },
    { label: "Revenue", value: 1280, type: "money" },
  ],
  tables: [{ title: "Top Selling Items", columns: [{ key: "title" }], rows: [{ title: "Paneer Tikka", quantity_sold: 5 }] }],
  charts: [{ type: "pie", title: "Payments by Method", data: [] }],
};

test("a question is matched to a report builder", () => {
  assert.equal(reportService.pickReport("What were my top selling items today?").reportId, "top-selling-items");
  assert.equal(reportService.pickReport("How many guests did we have today?").reportId, "customer-summary");
  assert.equal(reportService.pickReport("Show me the labour cost for this month").reportId, "labour-cost");
  assert.equal(reportService.pickReport("Which items are running low?").reportId, "low-stock");
  assert.equal(reportService.pickReport("Show the GST summary").reportId, "gst-summary");
});

test("an unknown question falls back to the sales summary", () => {
  const match = reportService.pickReport("xyzzy");
  assert.equal(match.reportId, "sales-summary");
  assert.equal(match.confidence, 0);
});

test("the matcher is deterministic", () => {
  const question = "top selling items with the revenue";
  assert.deepEqual(reportService.pickReport(question), reportService.pickReport(question));
});

test("without a configured key the report refuses instead of answering", async () => {
  clearAiEnv();
  await withStub({ rules: [{ match: "FROM tenants", rows: [{ ai_enabled: 1 }] }] }, async () => {
    await assert.rejects(
      () =>
        reportService.answerReportQuestion({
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

test("the report returns the standard envelope", async () => {
  process.env.AI_PROVIDER_API_KEY = "test-key";
  await withStub(
    { rules: [{ match: "FROM tenants", rows: [{ ai_enabled: 1 }] }] },
    async () => {
      const calls = [];
      const result = await reportService.answerReportQuestion({
        tenantId: TENANT,
        username: "chef",
        question: "What was the revenue today?",
        fetchImpl: fakeFetch({ content: "The revenue was 1280 over 12 orders." }),
        runner: async (reportId, type, from, to, tenantId) => {
          calls.push({ reportId, type, from, to, tenantId });
          return ENVELOPE;
        },
      });

      assert.equal(calls.length, 1);
      assert.equal(calls[0].tenantId, TENANT);
      assert.equal(calls[0].type, "today");

      // The envelope is untouched.
      assert.equal(result.reportId, "sales-summary");
      assert.equal(result.title, "Sales Summary");
      assert.equal(result.currency, "INR");
      assert.equal(result.summary.length, 2);
      assert.equal(result.tables.length, 1);
      assert.equal(result.charts.length, 1);

      // The narrative is grounded.
      assert.equal(result.verified, true);
      assert.equal(result.answer, "The revenue was 1280 over 12 orders.");
    }
  );
  clearAiEnv();
});

test("a narrative with an untraceable figure is stripped", async () => {
  process.env.AI_PROVIDER_API_KEY = "test-key";
  await withStub(
    { rules: [{ match: "FROM tenants", rows: [{ ai_enabled: 1 }] }] },
    async () => {
      const result = await reportService.answerReportQuestion({
        tenantId: TENANT,
        username: "chef",
        question: "What was the revenue today?",
        fetchImpl: fakeFetch({ content: "The revenue was 1280 and the profit was 999999." }),
        runner: async () => ENVELOPE,
      });

      assert.equal(result.verified, false);
      assert.ok(!result.answer.includes("999999"));
      assert.ok(result.violations.some((violation) => violation.value === 999999));
    }
  );
  clearAiEnv();
});
