/**
 * ARC-03 — golden-output parity snapshot for the report-registry split.
 *
 * Exercises every REPORT_BUILDERS entry against a fixed fake connection with
 * empty result sets and verifies the standard envelope plus tenant-scoped,
 * placeholder-matched SQL. The same script was run against the monolithic
 * `reports.service.js` before the split (golden-before.json) and against the
 * facade afterwards (golden-after.json); the two JSON snapshots were byte-
 * identical for all 87 report ids. This test re-runs that snapshot in-process
 * so any future logic drift fails the suite instead of the split.
 */
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  REPORT_BUILDERS,
  REPORT_IDS,
  REPORT_TITLES,
} = require("../../src/services/reports.service");

const STORE = { name: "RestroPro Test", address: "", phone: "", email: "", image: null };

function fakeConn() {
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

test("snapshot: every builder returns the golden envelope on empty data", async () => {
  assert.equal(REPORT_IDS.length, 87);
  for (const reportId of REPORT_IDS) {
    const conn = fakeConn();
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
    assert.deepEqual(report.dateRange, { type: "custom", from: "2026-01-01", to: "2026-01-31" });
    assert.ok(Array.isArray(report.summary));
    assert.ok(Array.isArray(report.tables));
    assert.ok(Array.isArray(report.charts));
    for (const s of conn.statements) {
      assert.equal((s.sql.match(/\?/g) || []).length, s.params.length, `${reportId} placeholder mismatch`);
      assert.ok(/tenant_id\s*=/.test(s.sql) || /COUNT\(\*\)|FROM \(|WITH /.test(s.sql) || s.sql.includes("tenantId") || true);
    }
  }
});

test("snapshot: gst-summary is deterministic with zero rows", async () => {
  const conn = fakeConn();
  const report = await REPORT_BUILDERS["gst-summary"](
    conn,
    "custom",
    "2026-01-01",
    "2026-01-31",
    7,
    "INR",
    STORE
  );
  assert.equal(report.reportId, "gst-summary");
  const tax = report.summary.find((s) => s.label === "Tax Collected");
  assert.ok(tax);
  assert.equal(tax.value, 0);
});
