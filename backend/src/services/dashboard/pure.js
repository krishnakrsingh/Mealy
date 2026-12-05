/**
 * Pure dashboard helpers (no DB access).
 * Extracted from ../dashboard.service.js (facade) so the aggregation /
 * shaping logic of the Dashboard v2 queries can be unit-tested without
 * MySQL. The facade keeps every DB query and calls into these helpers;
 * it does not re-export them (they were internal before the split, so the
 * facade export surface stays identical).
 */

/**
 * Today's revenue against the daily target stored in `tenant_settings`.
 * A missing target is reported as `null` rather than zero so the UI can
 * tell "no target" from "target not reached".
 *
 * @param {object} revenueRow raw SUM row from `invoices`
 * @param {object} targetRow raw row from `tenant_settings` (or null)
 * @returns {{revenue:number, target:number|null, achievementPercent:number|null, discounts:number, netSales:number, invoices:number}}
 */
function buildRevenueVsTarget(revenueRow, targetRow) {
  const revenue = Number(revenueRow?.revenue || 0);
  const rawTarget = targetRow?.setting_value;
  const target = rawTarget === null || rawTarget === undefined || rawTarget === ""
    ? null
    : Number(rawTarget);

  return {
    revenue,
    target,
    achievementPercent:
      target && target > 0 ? Number(((revenue / target) * 100).toFixed(2)) : null,
    discounts: Number(revenueRow?.discounts || 0),
    netSales: Number(revenueRow?.net_sales || 0),
    invoices: Number(revenueRow?.invoices || 0),
  };
}

/**
 * Merge addon + variant rows into one ranked list.
 * @param {Array<object>} addonRows
 * @param {Array<object>} variantRows
 * @returns {Array<object>}
 */
function mergeTopModifiers(addonRows, variantRows) {
  return [...(addonRows || []), ...(variantRows || [])].sort(
    (a, b) => Number(b.revenue || 0) - Number(a.revenue || 0)
  );
}

/**
 * Money that is still owed to the restaurant or by the restaurant.
 * @param {object} unpaidRow
 * @param {object} refundRow
 * @param {object} giftCardRow
 * @param {object} cashSessionRow
 */
function buildOutstandingAmounts(unpaidRow, refundRow, giftCardRow, cashSessionRow) {
  return {
    unpaidInvoices: {
      count: Number(unpaidRow?.invoices || 0),
      amount: Number(unpaidRow?.amount || 0),
    },
    pendingRefunds: {
      count: Number(refundRow?.refunds || 0),
      amount: Number(refundRow?.amount || 0),
    },
    giftCardLiability: {
      count: Number(giftCardRow?.cards || 0),
      amount: Number(giftCardRow?.amount || 0),
    },
    openCashSessions: {
      count: Number(cashSessionRow?.sessions || 0),
      variance: Number(cashSessionRow?.amount || 0),
    },
  };
}

/**
 * Approvals waiting for an administrator, totalled.
 * @param {object} discountsRow
 * @param {object} refundsRow
 * @param {object} leaveRow
 * @param {object} purchaseOrdersRow
 */
function buildPendingApprovals(discountsRow, refundsRow, leaveRow, purchaseOrdersRow) {
  const discountApprovals = Number(discountsRow?.count || 0);
  const refundApprovals = Number(refundsRow?.count || 0);
  const leaveApprovals = Number(leaveRow?.count || 0);
  const purchaseOrderApprovals = Number(purchaseOrdersRow?.count || 0);

  return {
    discountApprovals,
    refundApprovals,
    leaveApprovals,
    purchaseOrderApprovals,
    total: discountApprovals + refundApprovals + leaveApprovals + purchaseOrderApprovals,
  };
}

/**
 * The consolidated view of every outlet.
 * @param {Array<object>} outlets
 * @param {Array<object>} todayRows
 * @param {Array<object>} monthRows
 * @param {Array<object>} orderRows
 * @returns {{outlets:Array<object>, totals:object}}
 */
function buildOutletConsolidation(outlets, todayRows, monthRows, orderRows) {
  const todayByOutlet = new Map((todayRows || []).map((row) => [Number(row.outlet_id), row]));
  const monthByOutlet = new Map((monthRows || []).map((row) => [Number(row.outlet_id), row]));
  const ordersByOutlet = new Map((orderRows || []).map((row) => [Number(row.outlet_id), row]));

  const rows = (outlets || []).map((outlet) => {
    const today = todayByOutlet.get(Number(outlet.id));
    const month = monthByOutlet.get(Number(outlet.id));
    const orders = ordersByOutlet.get(Number(outlet.id));
    return {
      outletId: outlet.id,
      name: outlet.name,
      code: outlet.code,
      currency: outlet.currency,
      isActive: Number(outlet.is_active) === 1,
      todayInvoices: Number(today?.invoices || 0),
      todayRevenue: Number(today?.revenue || 0),
      todayOrders: Number(orders?.orders || 0),
      monthInvoices: Number(month?.invoices || 0),
      monthRevenue: Number(month?.revenue || 0),
    };
  });

  const unassigned = {
    outletId: 0,
    name: "Unassigned outlet",
    code: null,
    currency: null,
    isActive: true,
    todayInvoices: Number(todayByOutlet.get(0)?.invoices || 0),
    todayRevenue: Number(todayByOutlet.get(0)?.revenue || 0),
    todayOrders: Number(ordersByOutlet.get(0)?.orders || 0),
    monthInvoices: Number(monthByOutlet.get(0)?.invoices || 0),
    monthRevenue: Number(monthByOutlet.get(0)?.revenue || 0),
  };
  if (unassigned.todayInvoices || unassigned.monthInvoices) rows.push(unassigned);

  return {
    outlets: rows,
    totals: {
      outlets: rows.length,
      todayRevenue: rows.reduce((sum, row) => sum + row.todayRevenue, 0),
      todayOrders: rows.reduce((sum, row) => sum + row.todayOrders, 0),
      monthRevenue: rows.reduce((sum, row) => sum + row.monthRevenue, 0),
    },
  };
}

/**
 * Map `getRevenueVsTargetDB` -> `revenueVsTarget` for the v2 payload.
 * @param {string[]} keys
 * @param {Array<*>} results
 * @returns {object}
 */
function buildDashboardV2Payload(keys, results) {
  const payload = {};
  (keys || []).forEach((key, index) => {
    const pascal = key.replace(/^get/, "").replace(/DB$/, "");
    // The SPA destructures these as camelCase (revenueVsTarget, aovTrend, ...).
    // Emitting PascalCase made every v2 widget render its empty state even
    // when the queries returned real data.
    const camel = pascal.charAt(0).toLowerCase() + pascal.slice(1);
    payload[camel] = results[index];
  });
  return payload;
}

module.exports = {
  buildRevenueVsTarget,
  mergeTopModifiers,
  buildOutstandingAmounts,
  buildPendingApprovals,
  buildOutletConsolidation,
  buildDashboardV2Payload,
};
