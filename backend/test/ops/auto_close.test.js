/**
 * Auto check-close (3.7) — pure unit tests.
 *
 * Idempotency contract: a plan built from orders only ever contains checks
 * that are still open and never auto-closed, and the close SQL only touches
 * such rows — so a repeated run can neither double-close nor double-charge.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  AUTO_CLOSE_ACTOR,
  buildAutoClosePlan,
  closeWhereSql,
} = require("../../src/services/auto_close.service");

const openOrder = (id, total) => ({
  id,
  status: "pending",
  total_minor: total,
  auto_closed_at: null,
});
const orderWithMajorTotal = { id: 9, status: "unpaid", total: 12.34, auto_closed_at: null };
const completed = { id: 3, status: "completed", total_minor: 5000, auto_closed_at: null };
const cancelled = { id: 4, status: "cancelled", total_minor: 5000, auto_closed_at: null };
const alreadyAuto = { id: 5, status: "pending", total_minor: 700, auto_closed_at: "2026-10-23 01:00:00" };

/* -------------------------------------------------------------------------- */
/* The plan                                                                   */
/* -------------------------------------------------------------------------- */

test("the plan only contains open, never-auto-closed checks", () => {
  const plan = buildAutoClosePlan([openOrder(1, 15000), completed, cancelled, alreadyAuto, orderWithMajorTotal]);
  assert.deepEqual(
    plan.checks.map((c) => c.id),
    [1, 9]
  );
});

test("the actor and method are stamped on every planned check", () => {
  const plan = buildAutoClosePlan([openOrder(1, 15000)]);
  assert.equal(plan.checks[0].auto_closed_by, AUTO_CLOSE_ACTOR);
  assert.equal(plan.checks[0].method_type, "cash");
  assert.equal(plan.checks[0].total_minor, 15000);
});

test("the plan total is the exact sum of the planned checks", () => {
  const plan = buildAutoClosePlan([openOrder(1, 15000), openOrder(2, 45600), orderWithMajorTotal]);
  assert.equal(plan.total_minor, 15000 + 45600 + 1234);
});

test("a legacy major-unit total is converted at the boundary", () => {
  const plan = buildAutoClosePlan([orderWithMajorTotal]);
  assert.equal(plan.checks[0].total_minor, 1234);
});

test("an explicit method type is carried into the plan", () => {
  const plan = buildAutoClosePlan([openOrder(1, 100)], { methodType: "upi" });
  assert.equal(plan.method_type, "upi");
  assert.equal(plan.checks[0].method_type, "upi");
});

/* -------------------------------------------------------------------------- */
/* Idempotency                                                                */
/* -------------------------------------------------------------------------- */

test("running the close twice closes nothing the second time", () => {
  const orders = [openOrder(1, 15000), openOrder(2, 45600)];

  const first = buildAutoClosePlan(orders);
  assert.equal(first.checks.length, 2);
  assert.equal(first.total_minor, 60600);

  /* simulate the close UPDATE applying to every planned check */
  for (const check of first.checks) {
    const row = orders.find((o) => o.id === check.id);
    row.status = "completed";
    row.auto_closed_at = new Date().toISOString();
  }

  const second = buildAutoClosePlan(orders);
  assert.equal(second.checks.length, 0);
  assert.equal(second.total_minor, 0, "a second run must never charge again");
});

test("a charge carrying zero value is never swept", () => {
  const plan = buildAutoClosePlan([{ id: 1, status: "pending", total_minor: 0, auto_closed_at: null }]);
  assert.equal(plan.checks.length, 0);
});

/* -------------------------------------------------------------------------- */
/* The close guard SQL                                                        */
/* -------------------------------------------------------------------------- */

test("the close UPDATE is guarded by the open-checks clause", () => {
  const sql = closeWhereSql();
  assert.ok(sql.includes("status NOT IN ('completed','cancelled')"), sql);
  assert.ok(sql.includes("auto_closed_at IS NULL"), sql);
});
