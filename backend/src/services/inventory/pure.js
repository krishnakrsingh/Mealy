/**
 * PURE inventory numeric primitives.
 *
 * This module NEVER touches the database. It holds the quantity arithmetic,
 * weighted-average-cost roll-forward, stock status, and money shaping that
 * the hub facade (`inventory.service.js`) and every other service rely on.
 *
 * Keeping these helpers database-free guarantees the facade can stay
 * importable in tests without a DATABASE_URL and that no circular require
 * can form: this file only requires `utils/money`.
 */

const money = require("../../utils/money");

/**
 * Every quantity in the platform is stored as DECIMAL(14,4). To keep the
 * arithmetic exact the helpers below work on integers scaled by 10^4
 * ("ten-thousandths") and only convert back to a number at the boundary.
 */
const QTY_SCALE = 10000;

/**
 * @param {*} value
 * @returns {number} integer scaled by 10^4
 */
function toScaledQty(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * QTY_SCALE);
}

/**
 * @param {number} scaled integer scaled by 10^4
 * @returns {number} number rounded to 4 decimal places
 */
function fromScaledQty(scaled) {
  const n = Number(scaled);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n) / QTY_SCALE;
}

/**
 * Round a quantity to 4 decimal places (the DECIMAL(14,4) precision).
 * @param {*} value
 * @returns {number}
 */
function roundQty(value) {
  return fromScaledQty(toScaledQty(value));
}

/**
 * Add two quantities without float drift.
 * @param {number} a
 * @param {number} b
 * @returns {number}
 */
function addQty(a, b) {
  return fromScaledQty(toScaledQty(a) + toScaledQty(b));
}

/**
 * Subtract two quantities without float drift.
 * @param {number} a
 * @param {number} b
 * @returns {number}
 */
function subQty(a, b) {
  return fromScaledQty(toScaledQty(a) - toScaledQty(b));
}

/**
 * Compare two quantities.
 * @param {number} a
 * @param {number} b
 * @returns {number} -1 | 0 | 1
 */
function cmpQty(a, b) {
  const d = toScaledQty(a) - toScaledQty(b);
  return d < 0 ? -1 : d > 0 ? 1 : 0;
}

/**
 * Weighted average cost roll-forward (pure).
 *
 *   newCost = (oldQty * oldCost + receivedQty * receivedCost) / (oldQty + receivedQty)
 *
 * When the item had no stock the received cost simply becomes the new average.
 *
 * @param {number} currentQty
 * @param {number} currentAvgCost
 * @param {number} receivedQty
 * @param {number} receivedCost
 * @returns {number} the new weighted average unit cost (4 dp)
 */
function rollForwardAverageCost(currentQty, currentAvgCost, receivedQty, receivedCost) {
  const cq = toScaledQty(currentQty);
  const cc = toScaledQty(currentAvgCost);
  const rq = toScaledQty(receivedQty);
  const rc = toScaledQty(receivedCost);

  const newQty = cq + rq;
  if (newQty <= 0) return 0;

  // value is scaled by 10^8 (qty 10^4 * cost 10^4); dividing by newQty (10^4)
  // yields a cost scaled by 10^4 again.
  const value = cq * cc + rq * rc;
  return fromScaledQty(Math.round(value / newQty));
}

/**
 * Stock status of an item, derived from its quantity and threshold.
 * Mirrors the legacy behaviour: `out` when empty, `low` at or below the
 * threshold, `in` otherwise.
 *
 * @param {number} quantity
 * @param {number} minQuantityThreshold
 * @returns {"in"|"low"|"out"}
 */
function computeStockStatus(quantity, minQuantityThreshold) {
  const q = Number(quantity) || 0;
  const t = Number(minQuantityThreshold) || 0;
  if (q > 0 && q <= t) return "low";
  if (q > t) return "in";
  return "out";
}

/**
 * Shape a money amount for the API: minor units + a formatted string.
 * @param {number} major
 * @param {string} [currency]
 * @returns {{minor:number, formatted:string}}
 */
function shapeMoney(major, currency = "INR") {
  const minor = money.toMinor(major, currency);
  return { minor, formatted: money.format(minor, currency) };
}

/**
 * Signed delta for a movement type.
 * @param {string} movementType "IN" | "OUT" | "WASTAGE"
 * @param {number} quantity unsigned quantity (rounded inside)
 * @returns {number} signed delta
 */
function deltaForMovement(movementType, quantity) {
  switch (movementType) {
    case "IN":
      return roundQty(quantity);
    case "OUT":
    case "WASTAGE":
      return -1 * roundQty(quantity);
    default:
      return null;
  }
}

/**
 * Preview one bulk adjustment line.
 * @param {object} row cached inventory row (or null)
 * @param {*} targetQty raw target quantity
 * @returns {{current_quantity:number, new_quantity:number, delta:number, new_status:string}}
 */
function previewAdjustment(row, targetQty) {
  const current = roundQty(Number(row?.quantity) || 0);
  const target = roundQty(Number(targetQty));
  const newQuantity = target;
  return {
    current_quantity: current,
    new_quantity: newQuantity,
    delta: subQty(newQuantity, current),
    new_status: computeStockStatus(newQuantity, Number(row?.min_quantity_threshold) || 0),
  };
}

module.exports = {
  QTY_SCALE,
  toScaledQty,
  fromScaledQty,
  roundQty,
  addQty,
  subQty,
  cmpQty,
  rollForwardAverageCost,
  computeStockStatus,
  shapeMoney,
  deltaForMovement,
  previewAdjustment,
};
