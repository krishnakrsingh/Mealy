/**
 * Parcel / takeaway packing charge (feature 1.22).
 *
 * `store_details.packing_charge` (flat) and `packing_charge_per_item` (flag)
 * exist since migration 009; `menu_items.parcel_charge` (migration 032) is the
 * per-item override. The charge is computed as a service function the order
 * path calls — the order-total calculation itself is NOT rewritten.
 *
 * Tax: the charge is taxed at `store_details.packing_charge_tax_rate` when the
 * tenant configured one (0 = untaxed).
 */

let _pool = null;
function pool() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

/* ========================================================================== */
/* Pure helpers                                                               */
/* ========================================================================== */

const PACKED_ORDER_TYPES = Object.freeze(["takeaway"]);

/**
 * Compute the packing charge for an order.
 *
 * @param {object} input
 * @param {string} [input.orderType]            dine_in | takeaway | ...
 * @param {boolean} [input.applyToggle=true]    the per-order "apply packing charge" toggle
 * @param {Array}  [input.items]                [{ quantity, parcel_charge }] — parcel_charge in MAJOR units
 * @param {object} [input.settings]             { packing_charge, packing_charge_per_item, packing_charge_tax_rate, gst_inclusive }
 * @returns {{ applied: boolean, charge_minor: number, tax_minor: number,
 *            breakdown: Array<{item_id?:number, quantity:number, unit_minor:number, total_minor:number}>,
 *            tax_rate: number }}
 */
function computePackingCharge(input = {}) {
  const {
    orderType = "dine_in",
    applyToggle = true,
    items = [],
    settings = {},
  } = input;

  const empty = {
    applied: false,
    charge_minor: 0,
    tax_minor: 0,
    breakdown: [],
    tax_rate: 0,
  };

  if (!PACKED_ORDER_TYPES.includes(String(orderType))) return empty;
  if (applyToggle === false) return empty;

  const flat = Number(settings.packing_charge) || 0;
  const perItem = Number(settings.packing_charge_per_item) === 1 || settings.packing_charge_per_item === true;
  const taxRate = Math.max(0, Number(settings.packing_charge_tax_rate) || 0);

  const cart = (Array.isArray(items) ? items : []).map((item, index) => ({
    index,
    item_id: item.item_id ?? item.id ?? null,
    quantity: Math.max(0, Math.round(Number(item.quantity) || 0)),
    parcel_charge: item.parcel_charge === null || item.parcel_charge === undefined ? null : Number(item.parcel_charge) || 0,
  }));

  if (perItem) {
    let totalMinor = 0;
    const breakdown = [];
    for (const item of cart) {
      if (item.quantity <= 0) continue;
      /* the per-item override wins; the tenant default applies otherwise */
      const unitMajor = item.parcel_charge !== null ? item.parcel_charge : flat;
      if (!unitMajor || unitMajor <= 0) continue;
      const unitMinor = Math.round(unitMajor * 100);
      const lineMinor = unitMinor * item.quantity;
      totalMinor += lineMinor;
      breakdown.push({
        item_id: item.item_id,
        quantity: item.quantity,
        unit_minor: unitMinor,
        total_minor: lineMinor,
      });
    }
    return finish(totalMinor, taxRate, settings, breakdown);
  }

  /* flat: one charge for the whole order */
  if (flat <= 0) return empty;
  const totalMinor = Math.round(flat * 100);
  return finish(totalMinor, taxRate, settings, [
    { item_id: null, quantity: 1, unit_minor: totalMinor, total_minor: totalMinor },
  ]);
}

function finish(chargeMinor, taxRate, settings, breakdown) {
  if (chargeMinor <= 0) {
    return { applied: false, charge_minor: 0, tax_minor: 0, breakdown: [], tax_rate: 0 };
  }
  const inclusive = settings.gst_inclusive === true;
  let taxMinor = 0;
  if (taxRate > 0) {
    if (inclusive) {
      /* the charge is displayed tax-inclusive: extract, don't add */
      taxMinor = Math.round(chargeMinor - chargeMinor / (1 + taxRate / 100));
    } else {
      taxMinor = Math.round((chargeMinor * taxRate) / 100);
    }
  }
  return {
    applied: true,
    charge_minor: chargeMinor,
    tax_minor: taxMinor,
    breakdown,
    tax_rate: taxRate,
    gst_inclusive: inclusive,
  };
}

/**
 * The checkout totals helper: returns the charge + tax to ADD to the order
 * total (exclusive mode adds, inclusive mode is informational only because
 * computeGst handles extraction per line).
 */
function addToTotals(totals, packing) {
  const t = { ...totals };
  t.packing_charge_minor = packing.charge_minor;
  t.packing_tax_minor = packing.gst_inclusive ? 0 : packing.tax_minor;
  t.total_minor =
    (totals.total_minor || 0) + (packing.gst_inclusive ? 0 : packing.charge_minor + packing.tax_minor);
  return t;
}

/* ========================================================================== */
/* DB                                                                         */
/* ========================================================================== */

/**
 * The packing settings of a tenant (store_details row), with the GST mode.
 */
exports.getPackingSettingsDB = async (tenantId) => {
  const { queryOne } = pool();
  const row = await queryOne(
    `SELECT packing_charge, packing_charge_per_item, packing_charge_tax_rate
       FROM store_details WHERE tenant_id = ? LIMIT 1`,
    [tenantId]
  );
  return {
    packing_charge: Number(row?.packing_charge || 0),
    packing_charge_per_item: Number(row?.packing_charge_per_item) === 1,
    packing_charge_tax_rate: Number(row?.packing_charge_tax_rate || 0),
  };
};

/**
 * Resolve + compute the charge for the POS checkout path.
 *
 * @param {number} tenantId
 * @param {object} input { order_type, apply_toggle, items, gst_inclusive }
 */
exports.resolveForCheckoutDB = async (tenantId, input = {}) => {
  const settings = await exports.getPackingSettingsDB(tenantId);
  return computePackingCharge({
    orderType: input.order_type,
    applyToggle: input.apply_toggle !== false,
    items: input.items || [],
    settings: { ...settings, gst_inclusive: input.gst_inclusive === true },
  });
};

exports.computePackingCharge = computePackingCharge;
exports.addToTotals = addToTotals;
exports.PACKED_ORDER_TYPES = PACKED_ORDER_TYPES;
