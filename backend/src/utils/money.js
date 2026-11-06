/**
 * Money helpers.
 *
 * All monetary values in the platform are stored and computed as INTEGER MINOR UNITS
 * (paise for INR, cents for USD, etc.). Never use floats for money.
 *
 * Legacy DECIMAL columns are converted on read with `fromMajor` / `toMajor`.
 */

const CURRENCY_MINOR_UNITS = {
  INR: 100,
  USD: 100,
  EUR: 100,
  GBP: 100,
  AUD: 100,
  AED: 100,
  SGD: 100,
  ZAR: 100,
  BDT: 100,
  NPR: 100,
  LKR: 100,
  JPY: 1,
  KRW: 1,
  VND: 1,
};

const ZERO_DECIMAL_CURRENCIES = Object.keys(CURRENCY_MINOR_UNITS).filter(
  (c) => CURRENCY_MINOR_UNITS[c] === 1
);

/**
 * Minor units per major unit for a currency.
 * @param {string} currency ISO-4217 code
 * @returns {number}
 */
function minorUnits(currency = "INR") {
  const code = String(currency || "INR").toUpperCase();
  return CURRENCY_MINOR_UNITS[code] || 100;
}

/**
 * Convert a major-unit amount (e.g. 123.45 rupees) to minor units (12345).
 * Rounds half-away-from-zero to avoid float drift.
 * @param {number|string} major
 * @param {string} currency
 * @returns {number} integer minor units
 */
function toMinor(major, currency = "INR") {
  const num = typeof major === "string" ? Number(major.replace(/[^0-9.-]/g, "")) : Number(major);
  if (!Number.isFinite(num)) return 0;
  const factor = minorUnits(currency);
  return Math.round(num * factor);
}

/**
 * Convert minor units back to a major-unit Number (for display only).
 * @param {number} minor
 * @param {string} currency
 * @returns {number}
 */
function toMajor(minor, currency = "INR") {
  const num = Number(minor) || 0;
  return num / minorUnits(currency);
}

/**
 * Percentage of an integer minor amount, rounded half-up to the nearest minor unit.
 * @param {number} minorAmount
 * @param {number} percent
 * @returns {number}
 */
function percentOf(minorAmount, percent) {
  const amount = Math.round(Number(minorAmount) || 0);
  const pct = Number(percent) || 0;
  if (amount === 0 || pct === 0) return 0;
  return Math.round((amount * pct) / 100);
}

/**
 * Apply a percentage discount to an integer minor amount.
 * The result is never negative.
 * @param {number} minorAmount
 * @param {number} percent
 * @returns {number} discount amount in minor units
 */
function discountAmount(minorAmount, percent) {
  const amount = Math.round(Number(minorAmount) || 0);
  const pct = Number(percent) || 0;
  if (amount <= 0 || pct <= 0) return 0;
  const safePct = Math.min(pct, 100);
  return Math.min(Math.round((amount * safePct) / 100), amount);
}

/**
 * Distribute `total` minor units across `weights` so the parts sum exactly to total.
 * Uses largest-remainder so no minor unit is created or destroyed.
 * @param {number} total integer minor units
 * @param {number[]} weights
 * @returns {number[]} array of integers summing to total
 */
function allocate(total, weights) {
  const sum = Math.round(Number(total) || 0);
  const w = (weights || []).map((x) => Math.max(0, Number(x) || 0));
  if (w.length === 0) return [];
  const weightSum = w.reduce((a, b) => a + b, 0);
  if (weightSum === 0) {
    // even split
    const base = Math.floor(sum / w.length);
    const remainder = sum - base * w.length;
    return w.map((_, i) => base + (i < remainder ? 1 : 0));
  }
  const raw = w.map((x) => (sum * x) / weightSum);
  const floors = raw.map((x) => Math.floor(x));
  let remainder = sum - floors.reduce((a, b) => a + b, 0);
  const order = raw
    .map((x, i) => ({ i, frac: x - Math.floor(x) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  const out = floors.slice();
  for (let k = 0; k < order.length && remainder > 0; k++) {
    out[order[k].i] += 1;
    remainder -= 1;
  }
  // remainder can be negative if sum was negative
  while (remainder < 0) {
    const idx = out.findIndex((v) => v > 0);
    if (idx === -1) break;
    out[idx] -= 1;
    remainder += 1;
  }
  return out;
}

/**
 * Format minor units for display.
 * @param {number} minor
 * @param {string} currency
 * @param {string} locale
 * @returns {string}
 */
function format(minor, currency = "INR", locale = "en-IN") {
  const major = toMajor(minor, currency);
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: String(currency || "INR").toUpperCase(),
    }).format(major);
  } catch (e) {
    return `${currency} ${major.toFixed(2)}`;
  }
}

/**
 * Parse a user-entered money string into minor units. Handles "1,234.50", "₹99", "99/-".
 * @param {string|number} value
 * @param {string} currency
 * @returns {number}
 */
function parse(value, currency = "INR") {
  if (value === null || value === undefined || value === "") return 0;
  if (typeof value === "number") return toMinor(value, currency);
  const cleaned = String(value).replace(/[^0-9.\-]/g, "");
  return toMinor(cleaned, currency);
}

module.exports = {
  minorUnits,
  toMinor,
  toMajor,
  percentOf,
  discountAmount,
  allocate,
  format,
  parse,
  ZERO_DECIMAL_CURRENCIES,
};
