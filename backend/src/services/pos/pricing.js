"use strict";
/**
 * Pure POS pricing helpers (no DB access).
 * Moved verbatim from ../pos.service.js (Facade split).
 * No logic change.
 */
const { AppError } = require("../../utils/errors");

/**
 * Manager approval gate for discounts (MON-06).
 *
 * A discount that needs approval is never quietly applied and billed:
 * a cashier is refused with `DISCOUNT_APPROVAL_REQUIRED`; a manager must
 * approve with a reason, and the approver is recorded on the order rows.
 * A non-manager's combined discounts are capped per role.
 *
 * `context.discountIds` is the set of discount ids counted against the
 * cashier cap. From the POS checkout this is *every* discount that reached
 * the engine — manually requested, automatic, payment-method and coupon
 * (`coupon_<id>`) — so none of them can bypass DISCOUNT_EXCEEDS_CASHIER_CAP.
 * Direct callers that pass a narrow list keep the old manual-only meaning.
 */
function assertDiscountApproval(evaluation, context = {}) {
  const {
    isManager = false,
    discountIds = [],
    reasonId = null,
    cashierCapPercent = Number(process.env.CASHIER_MAX_DISCOUNT_PERCENT ?? 10),
  } = context;

  const manualIds = new Set((discountIds || []).map(String));
  const applied = evaluation?.applied || [];

  const needsApproval = applied.filter((a) => a.needs_approval);
  if (needsApproval.length) {
    if (!isManager) {
      throw AppError.forbidden(
        "DISCOUNT_APPROVAL_REQUIRED",
        "This discount requires a manager. Please ask a manager to approve it."
      );
    }
    if (!reasonId) {
      throw AppError.badRequest(
        "DISCOUNT_REASON_REQUIRED",
        "A manager-approved discount must carry a reason."
      );
    }
  }

  if (!isManager && Number.isFinite(cashierCapPercent) && cashierCapPercent >= 0) {
    const manualMinor = applied
      .filter((a) => manualIds.has(String(a.discount_id)))
      .reduce((sum, a) => sum + (a.amount_minor || 0), 0);
    const grossMinor = Number(evaluation?.totals?.gross_minor) || 0;
    const capMinor = Math.round((grossMinor * cashierCapPercent) / 100);
    if (manualMinor > capMinor) {
      throw AppError.forbidden(
        "DISCOUNT_EXCEEDS_CASHIER_CAP",
        `A cashier may not apply more than ${cashierCapPercent}% of the bill as a manual discount`
      );
    }
  }
}

/* Exposed so the gateway / kiosk / sync paths share one gate. */

/**
 * The payment method the guest settles with.
 *
 * A split bill can use several methods; the payment method discounts are
 * evaluated against the first (primary) method of the tender.
 *
 * @param {Array} payments
 * @returns {number|null}
 */
function resolveChosenPaymentMethodId(payments) {
  const list = Array.isArray(payments) ? payments : [];
  for (const payment of list) {
    const id = Number(payment?.payment_method_id);
    if (Number.isInteger(id) && id > 0) return id;
  }
  return null;
}

/**
 * Coerce an untrusted list of ids into a safe list of positive integers so it
 * can be bound with `?` placeholders instead of being concatenated into SQL.
 * @param {*} raw
 * @returns {number[]}
 */
function toIdList(raw) {
  const list = Array.isArray(raw) ? raw : raw === undefined || raw === null ? [] : [raw];
  const out = [];
  for (const value of list) {
    const n = Number(value);
    if (Number.isInteger(n) && n > 0) out.push(n);
  }
  return [...new Set(out)];
}

/**
 * True when a write lost an idempotency race on
 * `orders_tenant_client_request_id_unique` (MySQL errno 1062).
 * Invoice/token duplicates are NOT treated as a replay.
 */
function isDuplicateClientRequest(error, clientRequestId) {
  if (!clientRequestId) return false;
  const code = error?.code;
  const errno = Number(error?.errno ?? error?.number) || 0;
  if (code !== "ER_DUP_ENTRY" && errno !== 1062 && !/ER_DUP_ENTRY/.test(String(code))) {
    return false;
  }
  const hay = String(error?.message || error?.sqlMessage || "");
  return /client_request_id/i.test(hay);
}

/** Collect validated addon ids from a cart line / list of cart lines. */
function addonIdsForItem(item) {
  return toIdList(item?.addons_ids ?? item?.addonsIds ?? item?.addons ?? []);
}

module.exports = {
  assertDiscountApproval,
  resolveChosenPaymentMethodId,
  toIdList,
  isDuplicateClientRequest,
  addonIdsForItem,
};
