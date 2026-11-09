/**
 * Facade split: superadmin.service re-exports the pure helpers from
 * superadmin/pure. The public export surface (Object.keys) must be
 * identical before and after the split.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const facade = require("../../src/services/superadmin.service");
const pure = require("../../src/services/superadmin/pure");

test("the superadmin facade keeps an identical export surface", () => {
  assert.deepEqual(Object.keys(facade), [
    "signInDB",
    "getAdminUserDB",
    "getOrdersProcessedTodayDB",
    "getSalesVolumeTodayDB",
    "getSubscriptionRowsDB",
    "getMRRValueDB",
    "getARRValueDB",
    "getRevenueMetricsDB",
    "getTenantLifecycleDB",
    "computeMrr",
    "toMonthlyAmount",
    "isRevenueGenerating",
    "ACTIVE_SUBSCRIPTION_STATUSES",
    "getActiveTenantsDB",
    "getInActiveTenantsDB",
    "getAllTenantsDB",
    "getTenantSubscriptionHistoryDB",
    "getTenantTotalUsersDB",
    "getTenantDetailsDB",
    "getTenantStoreDetailsDB",
    "getTenantsDB",
    "addTenantDB",
    "getTenantCntByIdDB",
    "getTenantDetailsByIdDB",
    "updateTenantDB",
    "logoutAllUsersOfTenantDB",
    "deleteTenantDB",
    "getRestaurantsTotalCustomersDB",
    "getTenantsDataByStatusDB",
    "getSuperAdminTopSellingItemsDB",
    "getSuperAdminSalesVolumeDB",
    "getSuperAdminOrdersProcessedDB",
    "upsertGatewayDB",
    "getGatewayDB",
    "updateGatewayStatusDB",
    "activatePaymentGatewayDB",
    "getAllPaymentGatewaysDB",
  ]);
});

test("the facade re-exports the pure functions (identity)", () => {
  assert.equal(facade.computeMrr, pure.computeMrr);
  assert.equal(facade.toMonthlyAmount, pure.toMonthlyAmount);
  assert.equal(facade.isRevenueGenerating, pure.isRevenueGenerating);
  assert.equal(facade.ACTIVE_SUBSCRIPTION_STATUSES, pure.ACTIVE_SUBSCRIPTION_STATUSES);
});

test("buildSubscriptionRows maps the raw rows into computeMrr shape", () => {
  const rows = pure.buildSubscriptionRows({
    tenants: [
      {
        tenant_id: 7,
        tenant_name: "Cafe",
        is_active: 1,
        payment_gateway_product_id: "prod_1",
        payment_gateway_price_id: "price_1",
        primary_currency: "INR",
        subscription_end: null,
        plan_id: 3,
        plan_title: "Starter",
      },
    ],
    history: [
      { tenant_id: 7, starts_on: "2026-01-01", expires_on: "2027-01-01", status: "created" },
    ],
    prices: [
      {
        id: 1,
        plan_id: 3,
        currency: "USD",
        frequency: "yearly",
        amount: 120,
        payment_gateway_price_id: "price_1",
        is_default: 1,
      },
    ],
    rates: [{ currency_code: "USD", rate_to_usd: 1 }],
  });

  assert.equal(rows.length, 1);
  assert.equal(rows[0].tenantId, 7);
  assert.equal(rows[0].currency, "USD");
  assert.equal(rows[0].frequency, "yearly");
  assert.equal(rows[0].isActive, true);

  const mrr = pure.computeMrr(rows, { now: Date.parse("2026-06-01T00:00:00Z") });
  assert.equal(mrr.mrr, 10); // 120 yearly → 10 monthly
});

test("the date-range builders are pure and unchanged", () => {
  const custom = pure.getFilterCondition("created_at", "custom", "2026-01-01", "2026-01-31");
  assert.deepEqual(custom.params, ["2026-01-01", "2026-01-31"]);
  assert.match(custom.filter, /DATE\(created_at\)/);

  const tenantCustom = pure.getFilterConditionForTenants("created_at", "custom", "2026-01-01", "2026-01-31");
  assert.deepEqual(tenantCustom.params, ["2026-01-01", "2026-01-31"]);

  assert.deepEqual(pure.getFilterCondition("created_at", "unknown", null, null), {
    params: [],
    filter: "",
  });
});
