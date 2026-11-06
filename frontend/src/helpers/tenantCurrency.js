/**
 * Tenant currency helpers.
 *
 * Money is always stored and transported as an integer amount of minor units
 * (paise for INR, cents for USD …). This module is the only place that turns
 * a minor-unit integer into something a human can read.
 *
 * The currency of the tenant is kept in a tiny external store so that a table
 * full of `Money` cells never triggers a request per cell. The store is fed
 * by `TenantCurrencyProvider`, which is mounted once for the authenticated
 * part of the application.
 */

/** The currency used when the tenant has not configured one yet. */
export const DEFAULT_CURRENCY = "INR";

/** Where the currency is remembered between reloads. */
export const CURRENCY_STORAGE_KEY = "restroprosaas__currency";

/** Locales used to format the amount. */
const LOCALE_BY_CURRENCY = {
  INR: "en-IN",
};

const formatterCache = new Map();

/**
 * A cached `Intl.NumberFormat` for the currency.
 *
 * @param {string} currency ISO 4217 code, e.g. `INR`.
 * @param {Intl.NumberFormatOptions} [options]
 * @returns {Intl.NumberFormat}
 */
export function getCurrencyFormatter(currency = DEFAULT_CURRENCY, options = {}) {
  const code = (currency || DEFAULT_CURRENCY).toUpperCase();
  const key = `${code}:${JSON.stringify(options)}`;

  if (!formatterCache.has(key)) {
    const locale = LOCALE_BY_CURRENCY[code] || "en-US";
    try {
      formatterCache.set(
        key,
        new Intl.NumberFormat(locale, {
          style: "currency",
          currency: code,
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
          ...options,
        })
      );
    } catch (error) {
      formatterCache.set(
        key,
        new Intl.NumberFormat("en-US", {
          style: "decimal",
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
          ...options,
        })
      );
    }
  }

  return formatterCache.get(key);
}

/**
 * Format a minor-unit integer as an amount of money.
 *
 * @param {number|string|null|undefined} minor The amount in minor units.
 * @param {string} [currency]
 * @param {Intl.NumberFormatOptions} [options]
 * @returns {string}
 */
export function formatMoney(minor, currency = DEFAULT_CURRENCY, options = {}) {
  const value = Number(minor);
  const amount = Number.isFinite(value) ? value / 100 : 0;

  try {
    return getCurrencyFormatter(currency, options).format(amount);
  } catch (error) {
    return amount.toFixed(2);
  }
}

/**
 * Format a major-unit amount (a number that already is in rupees / dollars).
 *
 * @param {number|string|null|undefined} amount
 * @param {string} [currency]
 * @param {Intl.NumberFormatOptions} [options]
 */
export function formatMajorMoney(amount, currency = DEFAULT_CURRENCY, options = {}) {
  const value = Number(amount);
  return formatMoney(Number.isFinite(value) ? value * 100 : 0, currency, options);
}

/**
 * Parse a user typed amount (major units) into minor units.
 *
 * @param {string|number} value
 * @returns {number} The amount in minor units, `0` when it is not a number.
 */
export function parseMoney(value) {
  const parsed = Number.parseFloat(String(value ?? "").replace(/[^0-9.-]/g, ""));
  if (!Number.isFinite(parsed)) return 0;
  return Math.round(parsed * 100);
}

/* ------------------------------------------------------------------ *
 * The currency store
 * ------------------------------------------------------------------ */

function readStoredCurrency() {
  try {
    const stored = window.localStorage.getItem(CURRENCY_STORAGE_KEY);
    if (stored) return stored;
  } catch (error) {
    /* storage disabled — the default is used */
  }
  return DEFAULT_CURRENCY;
}

let currentCurrency = typeof window === "undefined" ? DEFAULT_CURRENCY : readStoredCurrency();
const listeners = new Set();

/**
 * The currency of the tenant.
 * @returns {string}
 */
export function getTenantCurrency() {
  return currentCurrency;
}

/**
 * Remember the currency of the tenant.
 *
 * @param {string} code
 */
export function setTenantCurrency(code) {
  if (!code) return;
  currentCurrency = String(code).toUpperCase();
  try {
    window.localStorage.setItem(CURRENCY_STORAGE_KEY, currentCurrency);
  } catch (error) {
    /* storage disabled — the value is kept in memory only */
  }
  listeners.forEach((listener) => {
    try {
      listener(currentCurrency);
    } catch (error) {
      /* a broken listener must not break the others */
    }
  });
}

/**
 * Subscribe to currency changes.
 *
 * @param {(currency: string) => void} listener
 * @returns {() => void} The unsubscribe function.
 */
export function subscribeTenantCurrency(listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
