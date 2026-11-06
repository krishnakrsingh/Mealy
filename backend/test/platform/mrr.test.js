/**
 * The MRR / ARR of the platform must be REAL money, not a tenant count.
 *
 * The computation is pure: a fixture of subscriptions in, a number out.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  computeMrr,
  toMonthlyAmount,
  isRevenueGenerating,
} = require("../../src/services/superadmin.service");

const NOW = Date.parse("2026-10-22T00:00:00Z");

test("a yearly price contributes a twelfth to the MRR", () => {
  assert.equal(toMonthlyAmount(12000, "yearly"), 1000);
  assert.equal(toMonthlyAmount(999, "monthly"), 999);
  assert.equal(toMonthlyAmount(0, "yearly"), 0);
  assert.equal(toMonthlyAmount("nonsense", "monthly"), 0);
});

test("the MRR is computed from the subscription fixture", () => {
  const subscriptions = [
    {
      tenantId: 1,
      planTitle: "Starter",
      amount: 999,
      frequency: "monthly",
      currency: "INR",
      isActive: true,
      status: "created",
      expiresOn: "2027-01-01T00:00:00Z",
      usdRate: 1,
    },
    {
      tenantId: 2,
      planTitle: "Pro",
      amount: 12000,
      frequency: "yearly",
      currency: "INR",
      isActive: true,
      status: "updated",
      expiresOn: "2027-01-01T00:00:00Z",
      usdRate: 1,
    },
    {
      tenantId: 3,
      planTitle: "Pro",
      amount: 2999,
      frequency: "monthly",
      currency: "INR",
      isActive: true,
      status: "plan_changed",
      expiresOn: "2027-01-01T00:00:00Z",
      usdRate: 1,
    },
    {
      tenantId: 4,
      planTitle: "Starter",
      amount: 999,
      frequency: "monthly",
      currency: "INR",
      isActive: false,
      status: "cancelled",
      usdRate: 1,
    },
  ];

  const metrics = computeMrr(subscriptions, { now: NOW });

  // 999 + 12000/12 + 2999 = 4998. The cancelled tenant does not count.
  assert.equal(metrics.mrr, 4998);
  assert.equal(metrics.arr, 4998 * 12);
  assert.equal(metrics.mrrByCurrency.INR, 4998);
  assert.equal(metrics.mrrByPlan.Starter, 999);
  assert.equal(metrics.mrrByPlan.Pro, 1000 + 2999);
  assert.equal(metrics.activeSubscriptions, 3);
  assert.equal(metrics.churnedSubscriptions, 1);
  assert.equal(metrics.churnRate, 25);
});

test("an expired subscription does not generate revenue", () => {
  const expired = {
    tenantId: 9,
    amount: 999,
    frequency: "monthly",
    currency: "INR",
    isActive: true,
    status: "created",
    expiresOn: "2026-01-01T00:00:00Z",
    usdRate: 1,
  };
  assert.equal(isRevenueGenerating(expired, NOW), false);
  assert.equal(computeMrr([expired], { now: NOW }).mrr, 0);
  assert.equal(computeMrr([expired], { now: NOW }).churnedSubscriptions, 1);
});

test("a cancelled subscription does not generate revenue", () => {
  const cancelled = {
    tenantId: 10,
    amount: 999,
    frequency: "monthly",
    currency: "INR",
    isActive: true,
    status: "cancelled",
    usdRate: 1,
  };
  assert.equal(isRevenueGenerating(cancelled, NOW), false);
});

test("the MRR is converted into the base currency", () => {
  const subscriptions = [
    {
      tenantId: 1,
      amount: 1000,
      frequency: "monthly",
      currency: "INR",
      isActive: true,
      status: "created",
      usdRate: 0.012,
    },
  ];
  const metrics = computeMrr(subscriptions, { now: NOW });
  assert.equal(metrics.mrr, 12); // 1000 * 0.012
  assert.equal(metrics.mrrByCurrency.INR, 1000);
});

test("an empty platform has a MRR of zero", () => {
  const metrics = computeMrr([], { now: NOW });
  assert.equal(metrics.mrr, 0);
  assert.equal(metrics.arr, 0);
  assert.equal(metrics.churnRate, 0);
});
