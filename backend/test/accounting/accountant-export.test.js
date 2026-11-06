/**
 * Accountant hand-off pack (feature 10.14) — pure unit tests.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const accountant = require("../../src/services/accountant_export.service");
const reports = require("../../src/services/reports.service");

test("the default range is the current calendar month", () => {
  const range = accountant.defaultRange(new Date("2026-02-14T10:00:00Z"));
  assert.deepEqual(range, { from: "2026-02-01", to: "2026-02-28" });
});

test("the range falls back to this month when a bound is missing", () => {
  const range = accountant.resolveRange(null, null, new Date("2026-03-05T00:00:00Z"));
  assert.deepEqual(range, { from: "2026-03-01", to: "2026-03-31" });
});

test("an ISO timestamp is reduced to its date", () => {
  assert.equal(accountant.normaliseDate("2026-04-01T23:30:00Z"), "2026-04-01");
  assert.equal(accountant.normaliseDate("not-a-date"), null);
});

test("the end of the range cannot precede the start", () => {
  assert.throws(() => accountant.resolveRange("2026-04-10", "2026-04-01"), /start date/);
});

test("the pack file name carries the range", () => {
  assert.equal(
    accountant.packFilename({ from: "2026-04-01", to: "2026-04-30" }),
    "accountant-pack-2026-04-01-to-2026-04-30"
  );
});

test("the index CSV lists every file with its row count", () => {
  const csv = accountant.buildIndexCsv(
    { from: "2026-04-01", to: "2026-04-30" },
    [
      { name: "01-sales-summary.csv", reportId: "sales-summary", rowCount: 4 },
      { name: "02-invoice-register.csv", reportId: "invoice-register", rowCount: 12 },
    ]
  );
  assert.match(csv, /Accountant pack 2026-04-01 to 2026-04-30/);
  assert.match(csv, /01-sales-summary\.csv,sales-summary,4/);
  assert.match(csv, /02-invoice-register\.csv,invoice-register,12/);
});

test("every report of the pack really exists", () => {
  for (const entry of accountant.PACK_REPORTS) {
    assert.ok(
      reports.REPORT_BUILDERS[entry.reportId],
      `unknown report in the accountant pack: ${entry.reportId}`
    );
  }
});

test("only zip and csv packs are supported", () => {
  assert.deepEqual(accountant.PACK_FORMATS, ["zip", "csv"]);
});
