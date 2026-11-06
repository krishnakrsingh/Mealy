/**
 * The accounting report builders.
 *
 * Every new report builder must produce the standard report envelope, bind one
 * parameter per placeholder and be tenant scoped.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const { REPORT_BUILDERS, REPORT_TITLES, REPORT_IDS } = require("../../src/services/reports.service");

const ACCOUNTING_REPORTS = [
  "trial-balance",
  "profit-loss",
  "balance-sheet",
  "cash-flow",
  "day-book",
  "general-ledger",
  "aged-receivables",
  "aged-payables",
  "expense-report",
  "accounting-audit",
  "cash-settlement-audit",
  "budget-vs-actual",
];

const STORE = {
  name: "RestroPro Test",
  address: "",
  phone: "",
  email: "",
  image: null,
};

/**
 * A connection that records the statements instead of running them.
 */
function createFakeConnection() {
  const statements = [];
  return {
    statements,
    async query(sql, params = []) {
      statements.push({ sql, params });
      return [[], []];
    },
    release() {},
  };
}

test("every accounting report is registered with a title", () => {
  for (const reportId of ACCOUNTING_REPORTS) {
    assert.ok(REPORT_IDS.includes(reportId), `the report "${reportId}" is missing`);
    assert.ok(REPORT_TITLES[reportId], `the report "${reportId}" has no title`);
  }
});

test("every accounting report produces the standard envelope", async () => {
  for (const reportId of ACCOUNTING_REPORTS) {
    const conn = createFakeConnection();
    const report = await REPORT_BUILDERS[reportId](
      conn,
      "custom",
      "2026-01-01",
      "2026-01-31",
      7,
      "INR",
      STORE
    );

    assert.equal(report.reportId, reportId);
    assert.equal(report.title, REPORT_TITLES[reportId]);
    assert.equal(report.currency, "INR");
    assert.deepEqual(report.store, STORE);
    assert.equal(report.dateRange.from, "2026-01-01");
    assert.equal(report.dateRange.to, "2026-01-31");
    assert.ok(Array.isArray(report.summary), `"${reportId}" has no summary`);
    assert.ok(Array.isArray(report.tables), `"${reportId}" has no tables`);
    assert.ok(Array.isArray(report.charts), `"${reportId}" has no charts`);
  }
});

test("every statement of an accounting report binds one parameter per placeholder", async () => {
  for (const reportId of ACCOUNTING_REPORTS) {
    const conn = createFakeConnection();
    await REPORT_BUILDERS[reportId](conn, "custom", "2026-01-01", "2026-01-31", 7, "INR", STORE);

    assert.ok(conn.statements.length > 0, `"${reportId}" ran no statement`);

    for (const statement of conn.statements) {
      const placeholders = (statement.sql.match(/\?/g) || []).length;
      assert.equal(
        placeholders,
        statement.params.length,
        `"${reportId}" has ${placeholders} placeholders but ${statement.params.length} parameters\n${statement.sql}`
      );
    }
  }
});

test("every statement of an accounting report is tenant scoped", async () => {
  for (const reportId of ACCOUNTING_REPORTS) {
    const conn = createFakeConnection();
    await REPORT_BUILDERS[reportId](conn, "today", null, null, 7, "INR", STORE);

    for (const statement of conn.statements) {
      assert.ok(
        /tenant_id\s*=/.test(statement.sql),
        `"${reportId}" runs a statement without a tenant filter:\n${statement.sql}`
      );
    }
  }
});
