/**
 * Bar: blind counts, variance posting, kegs and the liquor register.
 *
 * The variance posting is verified against an in-memory stock store that
 * mirrors the approval transaction: the count REPLACES the system quantity
 * (the adjustment is counted - system), lines inside the tolerance stay
 * unposted, every posted line is audited, all-or-nothing.
 *
 * Pure logic only — no database is needed.
 */

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  BAR_COUNT_STATUSES,
  canTransitionBarCount,
  canApproveAndPost,
  assertBarCountTransition,
  computeCountVariance,
  decideCountLineAction,
  countLineAdjustment,
  computeKegSoldAndLost,
  convertBarQuantity,
  buildLiquorRegisterCsv,
  buildNightAuditPlan,
} = require("../../src/services/bar.service");

/* -------------------------------------------------------------------------- */
/* The lifecycle                                                               */
/* -------------------------------------------------------------------------- */

test("the bar count statuses are the documented ones", () => {
  assert.deepEqual([...BAR_COUNT_STATUSES].sort(), [
    "approved",
    "cancelled",
    "counted",
    "draft",
    "pending_approval",
    "posted",
  ]);
});

test("a count follows draft -> counted -> pending_approval -> approved -> posted", () => {
  assert.equal(canTransitionBarCount("draft", "counted"), true);
  assert.equal(canTransitionBarCount("counted", "pending_approval"), true);
  assert.equal(canTransitionBarCount("pending_approval", "approved"), true);
  assert.equal(canTransitionBarCount("approved", "posted"), true);
});

test("approving may post directly from counted or approved", () => {
  assert.equal(canApproveAndPost("counted"), true);
  assert.equal(canApproveAndPost("pending_approval"), true);
  assert.equal(canApproveAndPost("approved"), true);
  assert.equal(canApproveAndPost("draft"), false);
  assert.equal(canApproveAndPost("posted"), false);
  assert.throws(
    () => assertBarCountTransition("posted", "counted"),
    (error) => error.status === 409 && error.code === "INVALID_BAR_COUNT_TRANSITION"
  );
});

/* -------------------------------------------------------------------------- */
/* Variance math                                                               */
/* -------------------------------------------------------------------------- */

test("the variance is counted minus system", () => {
  assert.equal(computeCountVariance(10, 8), -2);
  assert.equal(computeCountVariance(10, 12), 2);
  assert.equal(computeCountVariance(10, 10), 0);
});

test("a line inside the tolerance is not posted", () => {
  assert.deepEqual(decideCountLineAction(-0.05, 10, 1), { post: false, reason: "within_tolerance" });
  assert.deepEqual(decideCountLineAction(-0.5, 10, 1), { post: true, reason: "shortage" });
  assert.deepEqual(decideCountLineAction(0, 10, 0), { post: false, reason: "no_variance" });
});

test("with zero tolerance every variance is posted", () => {
  assert.deepEqual(decideCountLineAction(-0.01, 10, 0), { post: true, reason: "shortage" });
  assert.deepEqual(decideCountLineAction(0.01, 10, 0), { post: true, reason: "overage" });
});

test("the stock adjustment is the variance itself (count replaces system)", () => {
  assert.equal(countLineAdjustment(10, 8), -2);
  assert.equal(countLineAdjustment(10, 12), 2);
});

/* -------------------------------------------------------------------------- */
/* Kegs (unit-aware)                                                           */
/* -------------------------------------------------------------------------- */

test("a tapped-out keg compares dispensed vs register sold", () => {
  const { sold_quantity, lost_quantity } = computeKegSoldAndLost(50, 5, 42);
  assert.equal(sold_quantity, 42);
  assert.equal(lost_quantity, 3); // 45 dispensed - 42 sold
});

test("without a register figure everything dispensed counts as sold", () => {
  const { sold_quantity, lost_quantity } = computeKegSoldAndLost(50, 5);
  assert.equal(sold_quantity, 45);
  assert.equal(lost_quantity, 0);
});

test("kegs in litres convert to bottles in ml with the built-in table", () => {
  assert.equal(convertBarQuantity(1, "l", "ml"), 1000);
  assert.equal(convertBarQuantity(0.33, "l", "cl"), 33);
  assert.equal(convertBarQuantity(50, "l", "ml"), 50000);
  assert.equal(convertBarQuantity(5, "kg", "l"), null); // dimension mismatch
});

/* -------------------------------------------------------------------------- */
/* Night audit                                                                 */
/* -------------------------------------------------------------------------- */

test("the night audit posts only the approved counts", () => {
  const plan = buildNightAuditPlan([
    { id: 1, status: "approved", lines: [{ variance_quantity: -2, unit_cost: 5, status: "approved" }] },
    { id: 2, status: "counted", lines: [] },
    { id: 3, status: "approved", lines: [{ variance_quantity: 1, unit_cost: 10, status: "approved" }] },
  ]);
  assert.deepEqual(plan.to_post, [1, 3]);
  assert.equal(plan.summary.counts_posted, 2);
  assert.equal(plan.summary.variance_lines, 2);
  assert.equal(plan.summary.variance_value, 0); // (-2 x 5) + (1 x 10)
});

/* -------------------------------------------------------------------------- */
/* Variance posting (in-memory, audited)                                       */
/* -------------------------------------------------------------------------- */

/**
 * An in-memory stand-in mirroring the approval transaction: the tolerance
 * decision runs first, then the adjustments are applied with an audit log
 * and a liquor-register row, all-or-nothing.
 */
function createBarCountStore(initial = {}) {
  const stock = new Map(Object.entries(initial).map(([id, qty]) => [Number(id), qty]));
  const audit = [];
  const register = [];

  const apply = (itemId, delta, type) => {
    const current = stock.get(itemId) || 0;
    const next = Math.round((current + delta) * 10000) / 10000;
    if (next < 0) throw new Error("INSUFFICIENT_STOCK");
    stock.set(itemId, next);
    audit.push({ itemId, delta, type });
  };

  return {
    stock,
    audit,
    register,
    /** The equivalent of approveBarCountDB. */
    post(lines, tolerancePercent = 0) {
      const adjustments = [];
      lines.forEach((line) => {
        const variance = computeCountVariance(line.system_quantity, line.counted_quantity);
        const decision = decideCountLineAction(variance, line.system_quantity, tolerancePercent);
        if (decision.post) adjustments.push({ line, variance, decision });
      });
      adjustments.forEach(({ line, variance, decision }) => {
        apply(line.inventory_item_id, variance, variance < 0 ? "WASTAGE" : "IN");
        register.push({
          inventory_item_id: line.inventory_item_id,
          quantity_in: variance > 0 ? variance : 0,
          quantity_out: variance < 0 ? -variance : 0,
          note: decision.reason,
        });
      });
      return adjustments.length;
    },
  };
}

test("posting the variances adjusts the stock and is audited", () => {
  const store = createBarCountStore({ 1: 10, 2: 8, 3: 5 });

  const posted = store.post([
    { inventory_item_id: 1, system_quantity: 10, counted_quantity: 8, unit_cost: 4 },
    { inventory_item_id: 2, system_quantity: 8, counted_quantity: 9, unit_cost: 2 },
    { inventory_item_id: 3, system_quantity: 5, counted_quantity: 5, unit_cost: 1 },
  ]);

  assert.equal(posted, 2);
  assert.equal(store.stock.get(1), 8); // 2 missing -> wastage
  assert.equal(store.stock.get(2), 9); // 1 over -> back in
  assert.equal(store.stock.get(3), 5); // no variance
  assert.deepEqual(store.audit, [
    { itemId: 1, delta: -2, type: "WASTAGE" },
    { itemId: 2, delta: 1, type: "IN" },
  ]);
  assert.equal(store.register.length, 2);
  assert.equal(store.register[0].quantity_out, 2);
});

test("a line inside the tolerance is not posted", () => {
  const store = createBarCountStore({ 1: 10 });

  const posted = store.post(
    [{ inventory_item_id: 1, system_quantity: 10, counted_quantity: 9.95, unit_cost: 4 }],
    1 // 1% of 10 = 0.1 tolerance
  );

  assert.equal(posted, 0);
  assert.equal(store.stock.get(1), 10);
  assert.equal(store.audit.length, 0);
  assert.equal(store.register.length, 0);
});

/* -------------------------------------------------------------------------- */
/* Liquor register export                                                      */
/* -------------------------------------------------------------------------- */

test("the liquor register exports as CSV with an escaped note", () => {
  const csv = buildLiquorRegisterCsv([
    {
      created_at: "2026-10-22 20:00:00",
      item_title: "Kingfisher, draught",
      movement_type: "bar_count",
      quantity_in: 0,
      quantity_out: 2,
      balance_after: 8,
      unit_cost: 4,
      reference_type: "bar_count",
      reference_id: "12",
      note: 'shortage, "night audit"',
    },
  ]);
  const lines = csv.split("\n");
  assert.equal(lines[0], "created_at,item,movement_type,quantity_in,quantity_out,balance_after,unit_cost,reference_type,reference_id,note");
  assert.match(lines[1], /Kingfisher, draught/);
  assert.ok(lines[1].includes('""night audit""'));
});
