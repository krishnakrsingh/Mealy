/**
 * Pure guest-order helpers (no DB access).
 * Extracted from ../guest_order.service.js (facade) — see note there.
 *
 * Only `../../utils/money` and `../../utils/errors` are required, so this
 * module stays import-safe without a database and never requires the KOT
 * service (the facade's `deriveEtaForOrder` keeps its lazy kot require,
 * which is what keeps guest -> kot free of cycles).
 */

const money = require("../../utils/money");
const { AppError } = require("../../utils/errors");

/* Copied from ../payment_provider.service.js (source of truth there).
 * Duplicated here so this pure module does not transitively load the
 * gateway/DB layer just to render a checkout DTO. */
const PAYMENT_STATUS = Object.freeze({
  INITIATED: "initiated",
  CAPTURED: "captured",
  SETTLED: "settled",
  FAILED: "failed",
  REFUNDED: "refunded",
  PARTIALLY_REFUNDED: "partially_refunded",
});

const SANDBOX_NOTICE =
  "SANDBOX — this is a simulated payment. No real money was taken and no funds were settled.";

const GUEST_STATUSES = ["received", "preparing", "ready", "served", "cancelled"];
const EDITABLE_STATUSES = ["received", "preparing"];

/**
 * @param {object} row
 * @param {object} [extras] derived fields (ETA) computed by the callers
 */
function mapOrder(row, extras = {}) {
  if (!row) return null;
  return {
    id: Number(row.id),
    date: row.date,
    delivery_type: row.delivery_type,
    customer_type: row.customer_type,
    customer_id: row.customer_id,
    customer_name: row.customer_name ?? null,
    pickup_time: row.pickup_time ?? null,
    table_id: row.table_id === null ? null : Number(row.table_id),
    status: row.status,
    payment_status: row.payment_status,
    order_source: row.order_source || "qr",
    // SECURITY: never echo the session token in the order projection.
    // A caller who learns the token can hijack the cart / read / edit /
    // cancel the order, so anonymous reads must not receive it.
    subtotal: row.subtotal,
    tax_total: row.tax_total,
    service_charge: row.service_charge,
    total_amount: row.total_amount,
    currency: row.currency || "INR",
    subtotal_minor: money.toMinor(row.subtotal),
    tax_total_minor: money.toMinor(row.tax_total),
    service_charge_minor: money.toMinor(row.service_charge),
    total_minor: money.toMinor(row.total_amount),
    // FEA-03: promised-ready ETA derived from KOT batches (never persisted here).
    promised_ready_at: extras.promised_ready_at ?? row.promised_ready_at ?? null,
    eta_seconds: extras.eta_seconds ?? row.eta_seconds ?? null,
    eta_minutes: extras.eta_minutes ?? row.eta_minutes ?? null,
  };
}

/**
 * @param {object} row
 */
function mapOrderItem(row) {
  if (!row) return null;
  let addons = [];
  if (row.addons) {
    try {
      const parsed = typeof row.addons === "string" ? JSON.parse(row.addons) : row.addons;
      addons = Array.isArray(parsed) ? parsed : [];
    } catch (error) {
      addons = [];
    }
  }
  return {
    id: Number(row.id),
    order_id: Number(row.order_id),
    item_id: row.item_id === null ? null : Number(row.item_id),
    variant_id: row.variant_id === null ? null : Number(row.variant_id),
    title: row.item_title,
    variant_title: row.variant_title,
    quantity: Number(row.quantity),
    unit_price: row.unit_price,
    price: row.price,
    line_total: row.line_total,
    tax_amount: row.tax_amount,
    tax_rate: row.tax_rate,
    tax_type: row.tax_type,
    notes: row.notes,
    status: row.status,
    addons,
  };
}

/**
 * Derive the current guest facing status from the timeline.
 * @param {object[]} timeline
 */
function deriveGuestStatus(timeline = []) {
  let status = "received";
  for (const entry of timeline) {
    if (GUEST_STATUSES.includes(entry.status)) status = entry.status;
  }
  return status;
}

/**
 * Validate/normalise a takeaway pickup time.
 *
 * `null` (ASAP) is valid. A provided value must be an ISO-8601 date in the
 * future; anything else is a 400 so the guest never places a pickup order
 * for the past or with a malformed timestamp.
 *
 * @param {*} value ISO-8601 string, Date, or null/undefined
 * @param {Date} [now] injection seam for tests
 * @returns {Date|null}
 */
function normalizePickupTime(value, now = new Date()) {
  if (value === null || value === undefined || value === "") return null;
  let date = null;
  if (value instanceof Date) {
    date = value;
  } else if (typeof value === "string") {
    // Cheap ISO-8601 shape gate before parsing (Date.parse alone accepts
    // e.g. "Nov 6 2026"). Requires a leading YYYY-MM-DD.
    if (!/^\d{4}-\d{2}-\d{2}/.test(value.trim())) {
      throw AppError.badRequest("INVALID_PICKUP_TIME", "Pickup time must be an ISO-8601 date in the future");
    }
    date = new Date(value.trim());
  } else {
    throw AppError.badRequest("INVALID_PICKUP_TIME", "Pickup time must be an ISO-8601 date in the future");
  }
  if (!date || Number.isNaN(date.getTime())) {
    throw AppError.badRequest("INVALID_PICKUP_TIME", "Pickup time must be an ISO-8601 date in the future");
  }
  if (date.getTime() <= now.getTime()) {
    throw AppError.badRequest("INVALID_PICKUP_TIME", "Pickup time must be in the future (use null for ASAP)");
  }
  return date;
}

/**
 * Public projection of a checkout row.
 * @param {object} row
 */
function mapCheckout(row) {
  if (!row) return null;
  const isSandbox = Number(row.is_sandbox) === 1;
  return {
    checkout_token: row.checkout_token,
    status: row.status,
    payment_status: row.payment_status || PAYMENT_STATUS.INITIATED,
    settlement_status: row.settlement_status || "pending",
    is_sandbox: isSandbox,
    gateway: row.gateway,
    gateway_payment_id: row.gateway_payment_id,
    total_amount: row.total_amount,
    total_minor: money.toMinor(row.total_amount),
    currency: row.currency,
    order_id: row.order_id === null ? null : Number(row.order_id),
    invoice_id: row.invoice_id === null ? null : Number(row.invoice_id),
    failure_reason: row.failure_reason,
    client_payload: row.client_payload,
    notice: isSandbox ? SANDBOX_NOTICE : null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

module.exports = {
  PAYMENT_STATUS,
  SANDBOX_NOTICE,
  GUEST_STATUSES,
  EDITABLE_STATUSES,
  mapOrder,
  mapOrderItem,
  deriveGuestStatus,
  normalizePickupTime,
  mapCheckout,
};
