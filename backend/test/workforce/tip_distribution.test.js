/**
 * Tip distribution — the split must always sum back to the pool exactly.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  splitTipPool,
  shapeDistribution,
} = require("../../src/services/tip_distribution.service");

test("an even split of a pool that is not divisible sums back exactly", () => {
  const amounts = splitTipPool(10000, [{ weight: 1 }, { weight: 1 }, { weight: 1 }]);
  assert.equal(amounts.length, 3);
  assert.equal(
    amounts.reduce((sum, amount) => sum + amount, 0),
    10000
  );
});

test("a weighted split sums back exactly", () => {
  const amounts = splitTipPool(10000, [{ weight: 1 }, { weight: 2 }, { weight: 3 }]);
  assert.equal(
    amounts.reduce((sum, amount) => sum + amount, 0),
    10000
  );
  // 1/6, 2/6 and 3/6 of 100.00
  assert.equal(amounts[0] + amounts[1] + amounts[2], 10000);
  assert.ok(amounts[2] > amounts[1]);
  assert.ok(amounts[1] > amounts[0]);
});

test("a single recipient receives the whole pool", () => {
  const amounts = splitTipPool(9999, [{ weight: 5 }]);
  assert.deepEqual(amounts, [9999]);
});

test("a pool of zero is split into zero", () => {
  const amounts = splitTipPool(0, [{ weight: 1 }, { weight: 1 }]);
  assert.equal(
    amounts.reduce((sum, amount) => sum + amount, 0),
    0
  );
});

test("allocations without a weight share the pool evenly", () => {
  const amounts = splitTipPool(100, [{ }, { }]);
  assert.equal(
    amounts.reduce((sum, amount) => sum + amount, 0),
    100
  );
});

test("an empty allocation list is rejected", () => {
  assert.throws(() => splitTipPool(1000, []), /At least one allocation/);
});

test("a negative pool is rejected", () => {
  assert.throws(() => splitTipPool(-10, [{ weight: 1 }]), /cannot be negative/);
});

test("the shaped distribution reports whether the split is balanced", () => {
  const shaped = shapeDistribution({
    id: 1,
    tenant_id: 2,
    tip_pool_total: 100,
    status: "draft",
    entries: [
      { id: 1, employee_id: 5, amount: 33.34, weight: 1 },
      { id: 2, employee_id: 6, amount: 33.33, weight: 1 },
      { id: 3, employee_id: 7, amount: 33.33, weight: 1 },
    ],
  });

  assert.equal(shaped.tip_pool_total_minor, 10000);
  assert.equal(shaped.allocated_minor, 10000);
  assert.equal(shaped.is_balanced, true);
});

test("the shaped distribution flags an unbalanced split", () => {
  const shaped = shapeDistribution({
    id: 1,
    tenant_id: 2,
    tip_pool_total: 100,
    status: "draft",
    entries: [{ id: 1, employee_id: 5, amount: 50, weight: 1 }],
  });

  assert.equal(shaped.allocated_minor, 5000);
  assert.equal(shaped.is_balanced, false);
});
