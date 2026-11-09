/**
 * Pure delivery helpers (no DB access, no KOT require).
 * Extracted from ../delivery.service.js (facade) so the zone / fee /
 * transition rules stay unit-testable without MySQL and without pulling
 * the kitchen (`./kot.service`) into the import graph — the facade keeps
 * its lazy `require("./kot.service")` inside `createPosOrder` to avoid a
 * delivery -> kot cycle.
 */

const crypto = require("crypto");
const money = require("../../utils/money");

/** The delivery statuses. */
const DELIVERY_STATUSES = [
  "pending",
  "accepted",
  "rider_assigned",
  "on_the_way",
  "delivered",
  "failed",
  "cancelled",
];

/** The allowed status transitions. */
const DELIVERY_TRANSITIONS = {
  pending: ["accepted", "cancelled", "failed"],
  accepted: ["rider_assigned", "failed", "cancelled"],
  rider_assigned: ["on_the_way", "failed", "cancelled"],
  on_the_way: ["delivered", "failed"],
  delivered: [],
  failed: [],
  cancelled: [],
};

/** The zone geometries. */
const ZONE_TYPES = ["polygon", "rectangle", "circle"];

const DELIVERY_COLUMNS = `
  id, tenant_id, outlet_id, order_id, invoice_id, channel, aggregator, external_order_id,
  customer_name, customer_phone, address_line1, address_line2, city, pincode, latitude,
  longitude, delivery_fee, status, courier_id, eta_minutes, delivered_at, notes,
  created_by, public_token, delivery_zone_id, is_operator_supply, operator_gstin,
  tax_payable_by, failure_reason, created_at, updated_at
`;

/**
 * May a delivery move from one status to another?
 * @param {string} from
 * @param {string} to
 * @returns {boolean}
 */
function canTransitionDelivery(from, to) {
  if (!DELIVERY_STATUSES.includes(to)) return false;
  if (!from) return true;
  if (from === to) return true;
  const allowed = DELIVERY_TRANSITIONS[from];
  if (!allowed) return false;
  return allowed.includes(to);
}

/**
 * Read a money amount from a payload.
 *
 * `*_minor` values are already in minor units, the others are in major units.
 *
 * @param {object} payload
 * @returns {number} minor units
 */
function readAmountMinor(payload = {}) {
  if (payload.amount_minor !== undefined && payload.amount_minor !== null) {
    return Math.max(0, Math.round(Number(payload.amount_minor) || 0));
  }
  if (payload.order_amount_minor !== undefined && payload.order_amount_minor !== null) {
    return Math.max(0, Math.round(Number(payload.order_amount_minor) || 0));
  }
  const major = payload.amount ?? payload.order_amount ?? 0;
  return money.toMinor(major);
}

/**
 * The delivery fee of a zone.
 *
 * The fee is the zone fee, waived above the free-delivery threshold of the
 * zone (when it has one).
 *
 * @param {object} zone
 * @param {number} orderAmountMinor
 * @returns {{feeMinor:number, waived:boolean, freeAboveMinor:number}}
 */
function computeDeliveryFee(zone, orderAmountMinor) {
  const amount = Math.max(0, Number(orderAmountMinor || 0));
  if (!zone) return { feeMinor: 0, waived: false, freeAboveMinor: 0 };

  const fee = money.toMinor(zone.delivery_fee || 0);
  const freeAbove = money.toMinor(
    zone.free_delivery_above !== undefined && zone.free_delivery_above !== null
      ? zone.free_delivery_above
      : 0
  );

  if (freeAbove > 0 && amount >= freeAbove) {
    return { feeMinor: 0, waived: true, freeAboveMinor: freeAbove };
  }

  return { feeMinor: fee, waived: false, freeAboveMinor: freeAbove };
}

/**
 * A guest facing token.
 * @returns {string}
 */
function generatePublicToken() {
  return `dlv_${crypto.randomBytes(16).toString("hex")}`;
}

/**
 * Parse a JSON column without throwing.
 * @param {string} raw
 */
function safeJson(raw) {
  try {
    return JSON.parse(raw);
  } catch (error) {
    return null;
  }
}

/**
 * Normalise a zone row.
 * @param {object} row
 */
function decorateZone(row) {
  if (!row) return row;
  const shapeData = typeof row.shape_data === "string" ? safeJson(row.shape_data) : row.shape_data;
  return {
    ...row,
    id: Number(row.id),
    outlet_id: row.outlet_id === null ? null : Number(row.outlet_id),
    center_lat: row.center_lat === null ? null : Number(row.center_lat),
    center_lng: row.center_lng === null ? null : Number(row.center_lng),
    radius_meters: row.radius_meters === null ? null : Number(row.radius_meters),
    delivery_fee_minor: money.toMinor(row.delivery_fee || 0),
    delivery_fee: money.format(money.toMinor(row.delivery_fee || 0)),
    min_order_amount_minor: money.toMinor(row.min_order_amount || 0),
    min_order_amount: money.format(money.toMinor(row.min_order_amount || 0)),
    estimated_minutes:
      row.estimated_minutes === null ? null : Number(row.estimated_minutes),
    is_active: Number(row.is_active ?? 1),
    shape_data: shapeData ?? null,
  };
}

/**
 * Normalise a delivery order row.
 * @param {object} row
 */
function decorateOrder(row) {
  if (!row) return row;
  const feeMinor = money.toMinor(row.delivery_fee || 0);
  return {
    ...row,
    id: Number(row.id),
    order_id: row.order_id === null ? null : Number(row.order_id),
    invoice_id: row.invoice_id === null ? null : Number(row.invoice_id),
    courier_id: row.courier_id === null ? null : Number(row.courier_id),
    delivery_zone_id:
      row.delivery_zone_id === null ? null : Number(row.delivery_zone_id),
    latitude: row.latitude === null ? null : Number(row.latitude),
    longitude: row.longitude === null ? null : Number(row.longitude),
    delivery_fee_minor: feeMinor,
    delivery_fee: money.format(feeMinor),
    eta_minutes: row.eta_minutes === null ? null : Number(row.eta_minutes),
    is_operator_supply: Number(row.is_operator_supply ?? 0),
    tax_payable_by: row.tax_payable_by || "restaurant",
    status: String(row.status || "pending").toLowerCase(),
  };
}

module.exports = {
  DELIVERY_STATUSES,
  DELIVERY_TRANSITIONS,
  ZONE_TYPES,
  DELIVERY_COLUMNS,
  canTransitionDelivery,
  readAmountMinor,
  computeDeliveryFee,
  generatePublicToken,
  safeJson,
  decorateZone,
  decorateOrder,
};
