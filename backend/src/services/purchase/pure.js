/** Purchase pure helpers - extracted verbatim, no DB access. */
const { AppError } = require("../../utils/errors");
const money = require("../../utils/money");

/**
 * The purchase order lifecycle. Every transition is validated against this
 * map so an order can never skip a state.
 */
const PO_STATUSES = [
  "draft",
  "pending_approval",
  "approved",
  "ordered",
  "partially_received",
  "received",
  "cancelled",
];

/** Allowed transitions, keyed by the current status. */
const PO_TRANSITIONS = {
  draft: ["pending_approval", "cancelled"],
  pending_approval: ["approved", "draft", "cancelled"],
  approved: ["ordered", "pending_approval", "cancelled"],
  ordered: ["partially_received", "received", "cancelled"],
  partially_received: ["partially_received", "received"],
  received: [],
  cancelled: [],
};

/**
 * May a purchase order move from `from` to `to`?
 * @param {string} from
 * @param {string} to
 * @returns {boolean}
 */
function canTransitionPoStatus(from, to) {
  const allowed = PO_TRANSITIONS[from];
  if (!allowed) return false;
  return allowed.includes(to);
}

/**
 * Validate a transition, throwing an `AppError` when it is not allowed.
 * @param {string} from
 * @param {string} to
 */
function assertPoTransition(from, to) {
  if (!PO_STATUSES.includes(to)) {
    throw AppError.badRequest("INVALID_PO_STATUS", `Unknown purchase order status "${to}"`);
  }
  if (!canTransitionPoStatus(from, to)) {
    throw AppError.conflict(
      "INVALID_PO_TRANSITION",
      `A purchase order cannot move from "${from}" to "${to}"`
    );
  }
}

/**
 * Compute the totals of a purchase order (pure).
 *
 * Money is handled in integer minor units (paise) with `money.js`; only the
 * unit price keeps the 4 decimal precision of the DECIMAL(14,4) column.
 *
 * @param {Array<{quantity:number, unit_price:number, tax_rate:number}>} items
 * @returns {{sub_total:number, tax_total:number, total_amount:number,
 *            sub_total_minor:number, tax_total_minor:number, total_amount_minor:number,
 *            lines:Array}}
 */
function computePurchaseOrderTotals(items = []) {
  const PRICE_SCALE = 10000;
  const lines = [];
  let subTotalMinor = 0;
  let taxTotalMinor = 0;

  items.forEach((item) => {
    const qtyScaled = Math.round((Number(item.quantity) || 0) * PRICE_SCALE);
    const priceScaled = Math.round((Number(item.unit_price) || 0) * PRICE_SCALE);
    const taxRate = Number(item.tax_rate) || 0;

    // qty (1e4) * price (1e4) = 1e8 scaled major units
    const grossScaled = qtyScaled * priceScaled;
    const netMinor = Math.round(grossScaled / 1e6); // -> paise
    const taxMinor = money.percentOf(netMinor, taxRate);
    const lineTotalMinor = netMinor + taxMinor;

    subTotalMinor += netMinor;
    taxTotalMinor += taxMinor;

    lines.push({
      id: item.id ?? null,
      inventory_item_id: item.inventory_item_id ?? null,
      quantity: Number(item.quantity) || 0,
      unit_price: Number(item.unit_price) || 0,
      tax_rate: taxRate,
      net_minor: netMinor,
      tax_minor: taxMinor,
      line_total_minor: lineTotalMinor,
    });
  });

  const totalMinor = subTotalMinor + taxTotalMinor;

  return {
    sub_total: money.toMajor(subTotalMinor),
    tax_total: money.toMajor(taxTotalMinor),
    total_amount: money.toMajor(totalMinor),
    sub_total_minor: subTotalMinor,
    tax_total_minor: taxTotalMinor,
    total_amount_minor: totalMinor,
    lines,
  };
}

/**
 * The status a purchase order moves to after a goods receipt (pure).
 *
 * @param {string} currentStatus
 * @param {boolean} everythingReceived
 * @returns {string}
 */
function statusAfterReceipt(currentStatus, everythingReceived) {
  if (currentStatus !== "ordered" && currentStatus !== "partially_received") {
    throw AppError.conflict(
      "INVALID_PO_TRANSITION",
      `Goods cannot be received against a purchase order in "${currentStatus}"`
    );
  }
  return everythingReceived ? "received" : "partially_received";
}

/**
 * Price variance of a received line against the purchase order (pure).
 *
 * @param {number} poUnitPrice
 * @param {number} receivedUnitPrice
 * @param {number} quantity
 * @returns {{variance:number, variance_amount:number}}
 */
function computeReceiptPriceVariance(poUnitPrice, receivedUnitPrice, quantity) {
  const variance = Math.round(((Number(receivedUnitPrice) || 0) - (Number(poUnitPrice) || 0)) * 10000) / 10000;
  const amount = Math.round(variance * (Number(quantity) || 0) * 100) / 100;
  return { variance, variance_amount: amount };
}

/**
 * Build the fallback PO number `PO-{outlet}-{year}-{seq}`.
 * @param {number} outletId
 * @param {number} year
 * @param {number} seq
 * @returns {string}
 */
function formatPurchaseOrderNumber(outletId, year, seq) {
  return `PO-${Number(outletId) || 0}-${year}-${String(seq).padStart(4, "0")}`;
}

/**
 * Shape a purchase order row for the API.
 * @param {object} row
 */
function shapePurchaseOrder(row) {
  if (!row) return null;
  const shaped = { ...row };
  ["sub_total", "tax_total", "total_amount"].forEach((key) => {
    if (shaped[key] === null || shaped[key] === undefined) return;
    shaped[`${key}_minor`] = money.toMinor(shaped[key]);
    shaped[`${key}_formatted`] = money.format(shaped[`${key}_minor`]);
  });
  return shaped;
}

module.exports = { PO_STATUSES, PO_TRANSITIONS, canTransitionPoStatus, assertPoTransition, computePurchaseOrderTotals, statusAfterReceipt, computeReceiptPriceVariance, formatPurchaseOrderNumber, shapePurchaseOrder };
