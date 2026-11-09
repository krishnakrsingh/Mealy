"use strict";
/**
 * Pure superadmin calculations (no DB access).
 * Moved verbatim from ../superadmin.service.js (Facade split).
 * No logic change.
 *
 * Contains: catalog date-range math, subscription → MRR calculation,
 * and the subscription-row mapping that used to be inline in
 * getSubscriptionRowsDB.
 */

/**
 * The subscription statuses that still generate revenue.
 */
const ACTIVE_SUBSCRIPTION_STATUSES = ["created", "updated", "plan_changed", "cancelAtPeriodEnd"];

/**
 * The monthly value of a price. A yearly price contributes a twelfth.
 *
 * @param {number} amount
 * @param {string} frequency "monthly" | "yearly"
 * @returns {number}
 */
function toMonthlyAmount(amount, frequency) {
  const value = Number(amount || 0);
  if (!Number.isFinite(value)) return 0;
  if (String(frequency || "monthly").toLowerCase() === "yearly") {
    return Math.round(value / 12);
  }
  return Math.round(value);
}

/**
 * Whether a subscription still generates revenue.
 *
 * @param {object} subscription { isActive, status, expiresOn }
 * @param {number} [now] epoch ms
 * @returns {boolean}
 */
function isRevenueGenerating(subscription, now = Date.now()) {
  if (!subscription) return false;
  if (subscription.isActive === false || Number(subscription.isActive) === 0) return false;
  if (subscription.status && !ACTIVE_SUBSCRIPTION_STATUSES.includes(String(subscription.status))) return false;
  if (subscription.expiresOn) {
    const expires = new Date(subscription.expiresOn).getTime();
    if (Number.isFinite(expires) && expires < Number(now)) return false;
  }
  return true;
}

/**
 * Compute the MRR / ARR of a list of subscriptions.
 *
 * This is PURE: every input (the subscriptions, the clock) is explicit, so it
 * can be tested with a fixture (see test/platform/mrr.test.js).
 *
 * @param {Array<object>} subscriptions
 *   { tenantId, planTitle, amount, frequency, currency, isActive, status, expiresOn, usdRate }
 * @param {object} [options] { now }
 * @returns {{mrr:number, arr:number, mrrByCurrency:object, activeSubscriptions:number,
 *            churnedSubscriptions:number, churnRate:number, mrrByPlan:object}}
 */
function computeMrr(subscriptions = [], options = {}) {
  const now = options.now === undefined ? Date.now() : Number(options.now);

  const mrrByCurrency = {};
  const mrrByPlan = {};
  let mrr = 0;
  let activeSubscriptions = 0;
  let churnedSubscriptions = 0;

  for (const subscription of subscriptions || []) {
    if (!subscription) continue;

    const active = isRevenueGenerating(subscription, now);
    if (!active) {
      churnedSubscriptions += 1;
      continue;
    }
    activeSubscriptions += 1;

    const monthly = toMonthlyAmount(subscription.amount, subscription.frequency);
    const currency = subscription.currency || "INR";
    mrrByCurrency[currency] = (mrrByCurrency[currency] || 0) + monthly;

    const planTitle = subscription.planTitle || "unknown";
    mrrByPlan[planTitle] = (mrrByPlan[planTitle] || 0) + monthly;

    // The platform total is expressed in the base currency (USD by default).
    const rate = Number(subscription.usdRate);
    mrr += Number.isFinite(rate) && rate > 0 ? Math.round(monthly * rate) : monthly;
  }

  const subscriptionCount = activeSubscriptions + churnedSubscriptions;

  return {
    mrr,
    arr: mrr * 12,
    mrrByCurrency,
    mrrByPlan,
    activeSubscriptions,
    churnedSubscriptions,
    churnRate: subscriptionCount
      ? Number(((churnedSubscriptions / subscriptionCount) * 100).toFixed(2))
      : 0,
  };
}

/**
 * Map the raw DB rows (tenants + subscription_history + plan_prices +
 * exchange_rates) into the subscription rows `computeMrr` expects.
 * Pure: all inputs are explicit.
 *
 * @param {object} input
 * @param {Array} input.tenants
 * @param {Array} input.history
 * @param {Array} input.prices
 * @param {Array} input.rates
 * @returns {Array}
 */
function buildSubscriptionRows({ tenants = [], history = [], prices = [], rates = [] } = {}) {
  const historyByTenant = new Map();
  for (const row of history || []) {
    historyByTenant.set(Number(row.tenant_id), row);
  }

  const priceByGatewayId = new Map();
  const pricesByPlan = new Map();
  for (const price of prices || []) {
    if (price.payment_gateway_price_id) {
      priceByGatewayId.set(String(price.payment_gateway_price_id), price);
    }
    const list = pricesByPlan.get(Number(price.plan_id)) || [];
    list.push(price);
    pricesByPlan.set(Number(price.plan_id), list);
  }

  const rateByCurrency = new Map();
  for (const row of rates || []) {
    rateByCurrency.set(String(row.currency_code).toUpperCase(), Number(row.rate_to_usd));
  }

  const rows = [];
  for (const tenant of tenants || []) {
    const subscription = historyByTenant.get(Number(tenant.tenant_id));
    let price = tenant.payment_gateway_price_id
      ? priceByGatewayId.get(String(tenant.payment_gateway_price_id))
      : null;
    if (!price && tenant.plan_id) {
      const list = pricesByPlan.get(Number(tenant.plan_id)) || [];
      price = list.find((candidate) => Number(candidate.is_default) === 1) || list[0] || null;
    }

    const currency = (price && price.currency) || tenant.primary_currency || "INR";
    rows.push({
      tenantId: Number(tenant.tenant_id),
      tenantName: tenant.tenant_name,
      planTitle: tenant.plan_title,
      planId: tenant.plan_id,
      amount: price ? Number(price.amount || 0) : 0,
      frequency: price ? price.frequency : "monthly",
      currency,
      isActive: Number(tenant.is_active) === 1,
      status: subscription ? subscription.status : null,
      startsOn: subscription ? subscription.starts_on : null,
      expiresOn: subscription ? subscription.expires_on : tenant.subscription_end,
      usdRate: rateByCurrency.get(String(currency).toUpperCase()) || 1,
    });
  }

  return rows;
}

const getFilterConditionForTenants = (field, type, from, to) => {
  const params = [];
  let filter = '';

  switch (type) {
    case 'custom': {
      params.push(from, to);
      filter = `DATE(${field}) >= ? AND DATE(${field}) <= ?`;
      break;
    }
    case 'today': {
      filter = `DATE(${field}) = CURDATE()`;
      break;
    }
    case 'this_month': {
      filter = `YEAR(${field}) = YEAR(NOW()) AND MONTH(${field}) = MONTH(NOW())`;
      break;
    }
    case 'last_month': {
      filter = `YEAR(${field}) = YEAR(DATE_SUB(CURDATE(), INTERVAL 1 MONTH)) AND MONTH(${field}) = MONTH(DATE_SUB(CURDATE(), INTERVAL 1 MONTH))`;
      break;
    }
    case 'last_7days': {
      filter = `DATE(${field}) >= DATE_SUB(CURDATE(), INTERVAL 7 DAY)`;
      break;
    }
    case 'yesterday': {
      filter = `DATE(${field}) = DATE_SUB(CURDATE(), INTERVAL 1 DAY)`;
      break;
    }
    case 'tomorrow': {
      filter = `DATE(${field}) = DATE_ADD(CURDATE(), INTERVAL 1 DAY)`;
      break;
    }
    default: {
      filter = '';
    }
  }

  return { params, filter };
};

const getFilterCondition = (field, type, from, to) => {
  const params = [];
  let filter = '';

  switch (type) {
    case 'custom': {
      params.push(from, to);
      filter = `DATE(${field}) >= ? AND DATE(${field}) <= ?`;
      break;
    }
    case 'today': {
      filter = `DATE(${field}) = CURDATE()`;
      break;
    }
    case 'this_month': {
      filter = `YEAR(${field}) = YEAR(NOW()) AND MONTH(${field}) = MONTH(NOW())`;
      break;
    }
    case 'last_month': {
      // filter = `DATE(${field}) >= DATE_SUB(CURDATE(), INTERVAL 1 MONTH) AND DATE(${field}) <= CURDATE()`;
      filter = `MONTH(${field}) = MONTH(DATE_ADD(NOW(), INTERVAL -1 MONTH)) AND YEAR(${field}) = YEAR(DATE_ADD(NOW(), INTERVAL -1 MONTH))`;
      break;
    }
    case 'last_7days': {
      filter = `DATE(${field}) >= DATE_SUB(CURDATE(), INTERVAL 7 DAY) AND DATE(${field}) <= CURDATE()`;
      break;
    }
    case 'yesterday': {
      filter = `DATE(${field}) = DATE_SUB(CURDATE(), INTERVAL 1 DAY)`;
      break;
    }
    case 'tomorrow': {
      filter = `DATE(${field}) = DATE_ADD(CURDATE(), INTERVAL 1 DAY)`;
      break;
    }
    default: {
      filter = '';
    }
  }

  return { params, filter };
};

module.exports = {
  ACTIVE_SUBSCRIPTION_STATUSES,
  toMonthlyAmount,
  isRevenueGenerating,
  computeMrr,
  buildSubscriptionRows,
  getFilterConditionForTenants,
  getFilterCondition,
};
