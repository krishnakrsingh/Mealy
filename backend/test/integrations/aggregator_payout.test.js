/**
 * FEA-05: payout variance report — expected commission/fees vs actual received.
 * Fake pool only, no live MySQL.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../../src/db/pool");
const payouts = require("../../src/services/aggregator_payout.service");

test("expected net subtracts commission and fees", () => {
  assert.equal(payouts.computeExpectedNet({ gross: 1000, commission: 200, fees: 50 }), 750);
});

test("variance math: short-paid aggregator is flagged", () => {
  const v = payouts.computePayoutVariance({ expectedNet: 750, actualReceived: 700 });
  assert.equal(v.variance, -50);
  assert.ok(v.variancePct < 0);
  assert.ok(v.flags.includes("SHORT_PAID"));
  assert.ok(v.flags.includes("VARIANCE_ABOVE_THRESHOLD"));
});

test("a missing actual is flagged as a gap, not a silent zero", () => {
  const v = payouts.computePayoutVariance({ expectedNet: 750, actualReceived: null });
  assert.ok(v.flags.includes("MISSING_ACTUAL"));
  assert.equal(v.variance, null);
});

test("an on-time payout inside tolerance is not flagged", () => {
  const v = payouts.computePayoutVariance({ expectedNet: 1000, actualReceived: 995 });
  assert.equal(v.flags.length, 0);
});

test("report groups per provider per period and surfaces gaps", () => {
  const { rows, gaps } = payouts.buildVarianceReport([
    { provider: "zomato", period_start: "2026-04-01", period_end: "2026-04-30", expected_net: 750, actual_received: 750 },
    { provider: "swiggy", period_start: "2026-04-01", period_end: "2026-04-30", expected_net: 750, actual_received: 600 },
    { provider: "glovo", period_start: "2026-04-01", period_end: "2026-04-30", expected_net: 500, actual_received: null },
  ]);
  assert.equal(rows.length, 3);
  const flaggedProviders = gaps.map((g) => g.provider).sort();
  assert.deepEqual(flaggedProviders, ["glovo", "swiggy"]);
});

test("recordAggregatorPayoutDB computes the expected net and records actual", async () => {
  const stored = {
    id: 101,
    tenant_id: 2,
    provider: "zomato",
    period_start: "2026-04-01",
    period_end: "2026-04-30",
    gross_amount: "1000.00",
    expected_commission: "200.00",
    expected_fees: "50.00",
    expected_net: "750.00",
    actual_received: "700.00",
  };
  const calls = [];
  const handler = async (sql, params = []) => {
    calls.push({ sql, params });
    if (/INSERT INTO aggregator_payouts/i.test(sql)) return [{ insertId: 101 }];
    if (/SELECT \* FROM aggregator_payouts/i.test(sql)) return [stored];
    return [];
  };
  pool.setPool({
    query: handler,
    queryOne: handler,
    withTransaction: async (fn) => fn({ query: async () => [[]] }),
  });
  const row = await payouts.recordAggregatorPayoutDB(2, {
    provider: "zomato",
    period_start: "2026-04-01",
    period_end: "2026-04-30",
    gross_amount: 1000,
    expected_commission: 200,
    expected_fees: 50,
    actual_received: 700,
  });
  assert.equal(Number(row.expected_net), 750);
  assert.equal(row.variance, -50);
  assert.ok(row.flags.includes("SHORT_PAID"));
  assert.ok(calls.some((c) => /INSERT INTO aggregator_payouts/i.test(c.sql)));
});

test("getPayoutVarianceReportDB aggregates stored rows", async () => {
  const rows = [
    { provider: "zomato", period_start: "2026-04-01", period_end: "2026-04-30", expected_net: 750, actual_received: 750 },
  ];
  pool.setPool({
    query: async () => rows,
    queryOne: async () => null,
    withTransaction: async (fn) => fn({ query: async () => [[]] }),
  });
  const report = await payouts.getPayoutVarianceReportDB(2, {});
  assert.equal(report.rows.length, 1);
  assert.equal(report.rows[0].provider, "zomato");
  assert.equal(report.totals.expected_net, 750);
});
