"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  buildDashboardV2Payload,
} = require("../../src/services/dashboard/pure");

test("dashboard v2 payload keys match the SPA contract (camelCase)", () => {
  const payload = buildDashboardV2Payload(
    [
      "getRevenueVsTargetDB",
      "getAovTrendDB",
      "getNetRevenueAfterDiscountsDB",
      "getTopCategoriesDB",
    ],
    [1, 2, 3, 4]
  );

  assert.deepEqual(payload, {
    revenueVsTarget: 1,
    aovTrend: 2,
    netRevenueAfterDiscounts: 3,
    topCategories: 4,
  });
});
