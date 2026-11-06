/**
 * The offline payment rule.
 *
 * ONLY CASH may be captured without a live gateway round trip.
 *
 * A card, a UPI payment or any other online method needs the gateway to
 * authorise the money movement. Recording it offline would print a receipt
 * for money that was never collected, so the terminal refuses it *before* the
 * sale is queued — and the server refuses it again when the outbox is
 * replayed.
 *
 * This module is pure so the rule can be unit tested on its own.
 */

/** The method types that may be captured offline. */
export const OFFLINE_ALLOWED_METHOD_TYPES = Object.freeze(["cash"]);

/** The machine readable code of the refusal. */
export const OFFLINE_PAYMENT_REFUSED = "OFFLINE_NON_CASH_PAYMENT";

/**
 * The method type of a payment.
 *
 * @param {object} payment {method_type, payment_method_id}
 * @param {object|Map} [methods] payment_method_id -> method_type
 * @returns {string} "cash", "card", ... or "unknown"
 */
export function resolveMethodType(payment, methods = {}) {
  const explicit = String(payment?.method_type || "").trim().toLowerCase();
  if (explicit) return explicit;

  const id = payment?.payment_method_id;
  if (id === null || id === undefined || id === "") return "unknown";

  if (methods instanceof Map) {
    const found = methods.get(String(id)) ?? methods.get(Number(id));
    return found ? String(found).toLowerCase() : "unknown";
  }

  const found = methods?.[String(id)];
  return found ? String(found).toLowerCase() : "unknown";
}

/**
 * May this single payment be captured offline?
 *
 * @param {object} payment
 * @param {object|Map} [methods]
 * @returns {{allowed:boolean, code?:string, message?:string, methodType?:string}}
 */
export function classifyOfflinePayment(payment, methods = {}) {
  const methodType = resolveMethodType(payment, methods);

  if (OFFLINE_ALLOWED_METHOD_TYPES.includes(methodType)) {
    return { allowed: true, methodType };
  }

  return {
    allowed: false,
    code: OFFLINE_PAYMENT_REFUSED,
    methodType,
    message:
      methodType === "unknown"
        ? "Offline payments are limited to cash. This payment method is unknown, so it cannot be taken offline."
        : `Offline payments are limited to cash. "${methodType}" needs a live connection to the payment gateway.`,
  };
}

/**
 * May this list of payments be captured offline?
 *
 * @param {object[]} payments
 * @param {object|Map} [methods]
 * @returns {{allowed:boolean, code?:string, message?:string, offending?:object}}
 */
export function evaluateOfflinePayments(payments, methods = {}) {
  const list = Array.isArray(payments) ? payments : [];

  for (const payment of list) {
    const verdict = classifyOfflinePayment(payment, methods);
    if (verdict.allowed) continue;

    return {
      allowed: false,
      code: OFFLINE_PAYMENT_REFUSED,
      message: verdict.message,
      offending: {
        payment_method_id: payment?.payment_method_id ?? null,
        method_type: verdict.methodType,
      },
    };
  }

  return { allowed: true };
}

/**
 * The same rule, but it throws instead of returning a verdict.
 *
 * @param {object[]} payments
 * @param {object|Map} [methods]
 * @throws {Error} with `code === OFFLINE_PAYMENT_REFUSED`
 */
export function assertOfflinePaymentsAllowed(payments, methods = {}) {
  const verdict = evaluateOfflinePayments(payments, methods);
  if (verdict.allowed) return;

  const error = new Error(verdict.message);
  error.code = verdict.code;
  error.offending = verdict.offending;
  throw error;
}

/**
 * Is the terminal allowed to take this sale offline at all?
 *
 * @param {object} input {offline, payments, methods}
 * @returns {{allowed:boolean, code?:string, message?:string}}
 */
export function assertSaleAllowedOffline(input = {}) {
  if (!input.offline) return { allowed: true };
  const verdict = evaluateOfflinePayments(input.payments || [], input.methods || {});
  if (verdict.allowed) return { allowed: true };
  return { allowed: false, code: verdict.code, message: verdict.message };
}
