"use strict";
/**
 * Pure plan-catalog helpers (no DB access, no gateway calls).
 * Moved verbatim from ../plans.service.js (Facade split).
 * No logic change.
 *
 * Contains: the Paystack REST client factory, the plan-row → catalog
 * grouping (catalog shape), and the per-currency discounted price
 * calculation used when inserting plan_prices.
 */
const { applyDiscount } = require("../../utils/applyDiscount");

/**
 * A minimal Paystack REST client.
 *
 * The `paystack` npm package depends on the deprecated `request` library,
 * which drags in `form-data` with two critical advisories (unsafe boundary
 * generation and CRLF injection). Paystack's API is three simple REST calls,
 * so it is called directly over `fetch` instead.
 *
 * @param {string} secretKey
 * @returns {{plan:{create:Function, update:Function}, transaction:{initialize:Function}}}
 */
function createPaystackClient(secretKey) {
  const call = async (method, path, body) => {
    const response = await fetch(`https://api.paystack.co${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${secretKey}`,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

    const text = await response.text();
    let payload;
    try {
      payload = text ? JSON.parse(text) : {};
    } catch (error) {
      payload = { status: false, message: text };
    }

    if (!response.ok || payload.status === false) {
      const error = new Error(payload.message || `Paystack request failed (${response.status})`);
      error.code = payload.code || "PAYSTACK_ERROR";
      throw error;
    }
    return payload;
  };

  return {
    plan: {
      create: (body) => call("POST", "/plan", body),
      update: (id, body) => call("PUT", `/plan/${encodeURIComponent(id)}`, body),
    },
    transaction: {
      initialize: (body) => call("POST", "/transaction/initialize", body),
    },
  };
}

/**
 * Group joined plan/price rows into the plan catalog shape returned by
 * getPlansDB and getAllNonTrialPlans.
 *
 * @param {Array} rows joined rows from plans LEFT JOIN plan_prices
 * @param {object} [options] { includeGateway: boolean } — getPlansDB keeps
 *   the payment_gateway field; getAllNonTrialPlans does not.
 * @returns {Array} plans, each with a `prices` array
 */
function groupPlanRows(rows = [], options = {}) {
  const includeGateway = Boolean(options.includeGateway);
  return Object.values(
    (rows || []).reduce((acc, row) => {
      if (!acc[row.id]) {
        acc[row.id] = {
          id: row.id,
          title: row.title,
          ...(includeGateway ? { payment_gateway: row.payment_gateway } : {}),
          is_recommended: row.is_recommended,
          is_trial: row.is_trial,
          trial_days: row.trial_days,
          features_description: JSON.parse(row.features_description || "[]"),
          features: JSON.parse(row.features || "[]"),
          discount: row.discount,
          yearly_discount: row.yearly_discount,
          payment_gateway_product_id: row.payment_gateway_product_id,
          prices: [],
        };
      }

      if (row.price_id) {
        acc[row.id].prices.push({
          price_id: row.price_id,
          country: row.country,
          currency: row.currency,
          frequency: row.frequency,
          symbol: row.symbol,
          is_default: row.is_default,
          amount: row.amount,
          payment_gateway_price_id: row.payment_gateway_price_id,
          is_active: row.is_active,
        });
      }

      return acc;
    }, {})
  );
}

/**
 * Group the slim plan/price rows used by getAllPlans (no features, no
 * JSON parsing).
 *
 * @param {Array} rows
 * @returns {Array}
 */
function groupSlimPlanRows(rows = []) {
  const plansMap = {};

  for (const row of rows || []) {
    if (!plansMap[row.plan_id]) {
      plansMap[row.plan_id] = {
        id: row.plan_id,
        title: row.title,
        is_trial: row.is_trial,
        trial_days: row.trial_days,
        payment_gateway_product_id: row.payment_gateway_product_id,
        prices: [],
      };
    }

    if (row.payment_gateway_price_id) {
      plansMap[row.plan_id].prices.push({
        payment_gateway_price_id: row.payment_gateway_price_id,
        is_trial: row.price_is_trial,
        is_active: row.price_is_active,
      });
    }
  }

  return Object.values(plansMap);
}

/**
 * Compute the discounted monthly/yearly amount for each currency entry —
 * the pure part of the plan_prices insert in createPlanDB /
 * createPaystackPlanDB.
 *
 * @param {Array} currencies [{ country, currency, symbol, is_default, monthly, yearly }]
 * @param {number} discount monthly discount percent
 * @param {number} yearlyDiscount yearly discount percent
 * @returns {Array} entries with monthlyAmount/yearlyAmount attached
 */
function buildPlanPriceEntries(currencies = [], discount = 0, yearlyDiscount = 0) {
  return (currencies || []).map((c) => ({
    ...c,
    monthlyAmount: applyDiscount(c.monthly, discount),
    yearlyAmount: applyDiscount(c.yearly, yearlyDiscount),
  }));
}

module.exports = {
  createPaystackClient,
  groupPlanRows,
  groupSlimPlanRows,
  buildPlanPriceEntries,
};
