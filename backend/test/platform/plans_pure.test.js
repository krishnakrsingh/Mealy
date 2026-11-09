/**
 * Facade split: plans.service re-uses the pure catalog helpers from
 * plans/pure. The public export surface (Object.keys) must be identical
 * before and after the split.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const facade = require("../../src/services/plans.service");
const pure = require("../../src/services/plans/pure");

test("the plans facade keeps an identical export surface", () => {
  assert.deepEqual(Object.keys(facade), [
    "getPaymentGateway",
    "createPlanDB",
    "updatePlanDB",
    "updateTokenVersion",
    "updateTenantPlan",
    "resetQRMenuSettings",
    "getPlansDB",
    "getAllNonTrialPlans",
    "getPlanByIdDB",
    "getSubscriptionHistory",
    "deletePlanByIdDB",
    "deletePaystackPlanByIdDB",
    "fetchDetailsOfUserByIp",
    "createManageSubscriptionLink",
    "getAllPlans",
    "createPortalConfig",
    "getUserCountry",
    "createPaystackPlanDB",
    "updatePaystackPlanDB",
    "createPaystackPaymentLink",
    "getPaystackManageSubscriptionLink",
  ]);
});

test("groupPlanRows builds the catalog shape", () => {
  const plans = pure.groupPlanRows(
    [
      {
        id: 1,
        title: "Starter",
        payment_gateway: "stripe",
        is_recommended: 1,
        is_trial: 0,
        trial_days: null,
        features_description: '["a"]',
        features: '["b"]',
        discount: 0,
        yearly_discount: 0,
        payment_gateway_product_id: "prod_1",
        price_id: 11,
        country: "IN",
        currency: "INR",
        frequency: "monthly",
        symbol: "₹",
        is_default: 1,
        amount: 999,
        payment_gateway_price_id: "price_m",
        is_active: 1,
      },
      {
        id: 1,
        title: "Starter",
        payment_gateway: "stripe",
        is_recommended: 1,
        is_trial: 0,
        trial_days: null,
        features_description: '["a"]',
        features: '["b"]',
        discount: 0,
        yearly_discount: 0,
        payment_gateway_product_id: "prod_1",
        price_id: 12,
        country: "IN",
        currency: "INR",
        frequency: "yearly",
        symbol: "₹",
        is_default: 1,
        amount: 9999,
        payment_gateway_price_id: "price_y",
        is_active: 1,
      },
    ],
    { includeGateway: true }
  );

  assert.equal(plans.length, 1);
  assert.equal(plans[0].payment_gateway, "stripe");
  assert.deepEqual(plans[0].features, ["b"]);
  assert.equal(plans[0].prices.length, 2);
});

test("groupPlanRows without a gateway omits payment_gateway", () => {
  const plans = pure.groupPlanRows([
    {
      id: 1,
      title: "Starter",
      is_recommended: 0,
      is_trial: 0,
      trial_days: null,
      features_description: "[]",
      features: "[]",
      discount: 0,
      yearly_discount: 0,
      payment_gateway_product_id: "prod_1",
      price_id: null,
    },
  ]);

  assert.equal(plans.length, 1);
  assert.equal("payment_gateway" in plans[0], false);
  assert.deepEqual(plans[0].prices, []);
});

test("groupSlimPlanRows builds the slim catalog", () => {
  const plans = pure.groupSlimPlanRows([
    {
      plan_id: 1,
      title: "Starter",
      is_trial: 0,
      trial_days: null,
      payment_gateway_product_id: "prod_1",
      payment_gateway_price_id: "price_m",
      price_is_trial: 0,
      price_is_active: 1,
    },
    {
      plan_id: 1,
      title: "Starter",
      is_trial: 0,
      trial_days: null,
      payment_gateway_product_id: "prod_1",
      payment_gateway_price_id: null,
      price_is_trial: 0,
      price_is_active: 1,
    },
  ]);

  assert.equal(plans.length, 1);
  assert.equal(plans[0].prices.length, 1);
});

test("buildPlanPriceEntries applies the discounts", () => {
  const entries = pure.buildPlanPriceEntries(
    [{ country: "IN", currency: "INR", symbol: "₹", is_default: 1, monthly: 1000, yearly: 10000 }],
    10,
    20
  );

  assert.equal(entries.length, 1);
  assert.equal(entries[0].monthlyAmount, 900);
  assert.equal(entries[0].yearlyAmount, 8000);
});
