/**
 * Every new report builder is executed against a fake connection so the
 * placeholder count of every statement can be verified.
 *
 * A mismatch between the number of `?` placeholders and the number of bound
 * parameters is a runtime SQL error that would only show up in production, so
 * it is worth catching here.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/mealy_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const { REPORT_BUILDERS } = require("../../src/services/reports.service");

const NEW_REPORTS = [
  "discount-audit",
  "void-audit",
  "refund-report",  "tips-report",
  "menu-engineering",
  "food-cost",
  "wastage-analysis",
  "stock-valuation",
  "reorder-suggestions",  "waiter-performance",
  "peak-hours-staffing",
  "crm-retention",
  "gift-card-liability",  "gst-summary",
  "demand-forecast",
];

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

const STORE = {
  name: "Mealy Test",
  address: "",
  phone: "",
  email: "",
  image: null,
};

test("every new report builder produces the standard envelope", async () => {
  for (const reportId of NEW_REPORTS) {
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
    assert.equal(typeof report.title, "string");
    assert.ok(report.title.length > 0, `"${reportId}" has no title`);
    assert.equal(report.currency, "INR");
    assert.deepEqual(report.store, STORE);
    assert.ok(report.dateRange, `"${reportId}" has no date range`);
    assert.equal(report.dateRange.from, "2026-01-01");
    assert.equal(report.dateRange.to, "2026-01-31");
    assert.ok(Array.isArray(report.summary), `"${reportId}" has no summary`);
    assert.ok(Array.isArray(report.tables), `"${reportId}" has no tables`);
    assert.ok(Array.isArray(report.charts), `"${reportId}" has no charts`);
  }
});

test("every statement of a new report binds one parameter per placeholder", async () => {
  for (const reportId of NEW_REPORTS) {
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

test("every statement of a new report is tenant scoped", async () => {
  for (const reportId of NEW_REPORTS) {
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

test("the extended reports keep their original shape and gain the new data", async () => {
  const conn = createFakeConnection();
  const report = await REPORT_BUILDERS["kitchen-performance"](
    conn,
    "today",
    null,
    null,
    7,
    "INR",
    STORE
  );

  assert.equal(report.reportId, "kitchen-performance");
  assert.ok(report.tables.length >= 2, "the kitchen report lost its station table");
  assert.ok(
    report.tables.some((table) => table.title === "Prep Times by Station"),
    "the kitchen report has no prep times per station"
  );
  assert.ok(report.summary.some((item) => item.label === "Average Prep (min)"));

  const tableConn = createFakeConnection();
  const turnover = await REPORT_BUILDERS["table-turnover"](
    tableConn,
    "today",
    null,
    null,
    7,
    "INR",
    STORE
  );

  assert.equal(turnover.reportId, "table-turnover");
  const columns = turnover.tables[0].columns.map((column) => column.key);
  assert.ok(columns.includes("estimated_covers"), "the table turnover lost the covers");
  assert.ok(columns.includes("average_dwell_minutes"), "the table turnover lost the dwell time");
  assert.ok(columns.includes("revenue_per_table"), "the table turnover lost the revenue per table");
});

test("GSTR-1 date filters cannot bypass tenant isolation via an unparenthesised OR", async () => {
  const dbPool = require("../../src/db/pool");
  const gstService = require("../../src/services/gst.service");

  const statements = [];
  const fakePool = {
    query(sql, params = []) {
      statements.push({ sql, params });
      return Promise.resolve([]);
    },
    queryOne() {
      return Promise.resolve(null);
    },
  };

  const previousPool = dbPool.getPool();
  dbPool.setPool(fakePool);
  try {
    await gstService.buildGstr1ExportDB(7, {
      from: "2026-04-01",
      to: "2026-04-30",
      financial_year: "2026-27",
    });
  } finally {
    dbPool.setPool(previousPool);
  }

  const invoiceSql = statements.find((s) => /FROM invoices i/i.test(s.sql));
  assert.ok(invoiceSql, "GSTR-1 export did not query invoices");
  // Each OR-bearing date fragment must be wrapped in its own parentheses so the
  // tenant predicate and credit-note exclusion stay AND-ed with the whole group.
  // Without them, a sentinel row from another tenant with business_date IS NULL
  // (or a credit note) would leak into the GST return.
  assert.match(
    invoiceSql.sql,
    /i\.tenant_id = \? AND i\.is_credit_note = 0 AND \(i\.business_date >= \? OR \(i\.business_date IS NULL AND DATE\(i\.created_at\) >= \?\)\)/
  );
  assert.match(
    invoiceSql.sql,
    /AND \(i\.business_date <= \? OR \(i\.business_date IS NULL AND DATE\(i\.created_at\) <= \?\)\)/
  );
});
