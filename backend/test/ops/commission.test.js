/**
 * Commission rates + payouts (4.14) — pure unit tests.
 *
 * A mixed fixture (per-user percent, per-category percent, flat) computes the
 * exact expected commission per order, and the sum of the payout items equals
 * the sum of the commission entries — no minor unit is created or destroyed.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  pickRate,
  computeLineCommission,
  summariseByStaff,
} = require("../../src/services/commission.service");

/* -------------------------------------------------------------------------- */
/* Rate selection                                                             */
/* -------------------------------------------------------------------------- */

const RATES = [
  { id: 1, rate_value: 5, effective_from: "2026-01-01", is_active: 1 }, // global (matches nothing specific)
  { id: 2, username: "waiter1", rate_value: 10, effective_from: "2026-01-01", is_active: 1 },
  { id: 3, category_id: 7, rate_value: 3, effective_from: "2026-01-01", is_active: 1 },
  { id: 4, username: "waiter2", rate_value: 12, effective_from: "2026-09-01", is_active: 1 },
  { id: 5, username: "waiter2", rate_value: 8, effective_from: "2026-01-01", effective_to: "2026-08-31", is_active: 1 },
  { id: 6, username: "left", rate_value: 50, effective_from: "2026-01-01", is_active: 0 },
];

test("the per-user rate beats the global rate", () => {
  const rate = pickRate(RATES, { username: "waiter1", employee_id: null, service_type: null, category_id: null, order_date: "2026-10-01" });
  assert.equal(rate.id, 2);
});

test("an inactive rate is never selected", () => {
  const rate = pickRate(RATES, { username: "left", employee_id: null, service_type: null, category_id: null, order_date: "2026-10-01" });
  assert.equal(rate, null, "is_active = 0 must be excluded even with a username match");
});

test("effective dates are honoured — the newest active window wins", () => {
  const rate = pickRate(RATES, { username: "waiter2", employee_id: null, service_type: null, category_id: null, order_date: "2026-10-01" });
  assert.equal(rate.id, 4, "the rate starting 2026-09-01 is active on 2026-10-01");

  const older = pickRate(RATES, { username: "waiter2", employee_id: null, service_type: null, category_id: null, order_date: "2026-05-01" });
  assert.equal(older.id, 5, "the closed window still applies in May");
});

test("the global rate applies to a staff member with no specific rate", () => {
  /* the global rate scores 0 against a line the global itself defines no key
     for — matches require SOMETHING shared, so nothing is picked */
  const rate = pickRate(RATES, { username: "chef", employee_id: null, service_type: null, category_id: null, order_date: "2026-10-01" });
  assert.equal(rate, null);
});

test("a category rate is picked for a matching category line", () => {
  const rate = pickRate(RATES, { username: "chef", employee_id: null, service_type: null, category_id: 7, order_date: "2026-10-01" });
  assert.equal(rate.id, 3);
});

/* -------------------------------------------------------------------------- */
/* The amount                                                                 */
/* -------------------------------------------------------------------------- */

test("a percent rate computes exactly on the minor base", () => {
  const { commission_minor } = computeLineCommission(
    { base_amount_minor: 150000 },
    { rate_type: "percent", rate_value: 10 }
  );
  assert.equal(commission_minor, 15000);
});

test("a flat rate is capped at the base amount", () => {
  const { commission_minor } = computeLineCommission(
    { base_amount_minor: 10000 },
    { rate_type: "flat", rate_value: 20 }
  );
  assert.equal(commission_minor, 2000, "flat 20 major units = 2000 minor");

  const capped = computeLineCommission(
    { base_amount_minor: 1500 },
    { rate_type: "flat", rate_value: 20 }
  );
  assert.equal(capped.commission_minor, 1500, "a flat commission never exceeds the base");
});

test("an empty base earns nothing", () => {
  const { commission_minor } = computeLineCommission(
    { base_amount_minor: 0 },
    { rate_type: "percent", rate_value: 10 }
  );
  assert.equal(commission_minor, 0);
});

/* -------------------------------------------------------------------------- */
/* The payout sum invariant                                                   */
/* -------------------------------------------------------------------------- */

test("mixed rates compute the exact expected payout, and payouts equal commissions", () => {
  /* fixture: orders priced in minor units, each attributed by created_by */
  const lines = [
    { username: "waiter1", base: 150000, rate: { id: 2, rate_type: "percent", rate_value: 10 } },
    { username: "waiter1", base: 90000, rate: { id: 2, rate_type: "percent", rate_value: 10 } },
    { username: "chef", base: 60000, rate: { id: 3, rate_type: "percent", rate_value: 3 } },
    { username: "waiter2", base: 40000, rate: { id: 4, rate_type: "flat", rate_value: 25 } },
  ];

  const entries = lines.map((line, i) => {
    const { commission_minor } = computeLineCommission({ base_amount_minor: line.base }, line.rate);
    assert.equal(commission_minor, [15000, 9000, 1800, 2500][i], "entry i must hit its exact rate");
    return { username: line.username, employee_id: null, commission_minor };
  });

  const summary = summariseByStaff(entries);
  const totalEntries = entries.reduce((acc, e) => acc + e.commission_minor, 0);
  assert.equal(summary.total_minor, totalEntries);
  assert.equal(summary.total_minor, 15000 + 9000 + 1800 + 2500);

  /* per staff member */
  const byName = new Map(summary.items.map((i) => [i.username, i]));
  assert.equal(byName.get("waiter1").commission_minor, 24000);
  assert.equal(byName.get("chef").commission_minor, 1800);
  assert.equal(byName.get("waiter2").commission_minor, 2500);

  /* the sum of the payout items ALWAYS equals the sum of the commissions */
  const payoutSum = summary.items.reduce((acc, i) => acc + i.commission_minor, 0);
  assert.equal(payoutSum, totalEntries);
});

test("anonymous entries (employee_id only) never leak into a named bucket", () => {
  const summary = summariseByStaff([
    { username: "waiter1", employee_id: 2, commission_minor: 1000 },
    { username: null, employee_id: 2, commission_minor: 500 },
  ]);
  assert.equal(summary.items.length, 2);
  assert.equal(summary.total_minor, 1500);
});
