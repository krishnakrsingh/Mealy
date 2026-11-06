const ZERO_DECIMAL = ["JPY", "KRW"];

/**
 * Convert a major-unit amount to the minor unit Stripe expects.
 * CommonJS (the backend is CommonJS; this was ESM and broke `require`).
 *
 * @param {number} amount
 * @param {string} currency
 * @returns {number}
 */
function toStripeAmount(amount, currency) {
  if (!currency) return Math.round(amount);
  if (ZERO_DECIMAL.includes(String(currency).toUpperCase())) return Math.round(amount);
  return Math.round(amount * 100);
}

module.exports = { toStripeAmount, ZERO_DECIMAL };
