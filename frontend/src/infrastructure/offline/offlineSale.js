/**
 * The offline sale.
 *
 * This is the entry point the POS calls when the terminal is offline. It
 * enforces the one hard rule of the offline mode — only cash may be taken
 * without a gateway — and then commits the sale locally, in one
 * transaction, together with its outbox row.
 */

import { posStore } from "./posStore";
import { CONNECTIVITY_STATE } from "./connectivity";
import { assertOfflinePaymentsAllowed } from "./offlinePayments";

/**
 * Take a sale while the terminal is offline.
 *
 * @param {object} input
 * @param {object} input.checkout      the cart + the payments
 * @param {string} input.connectivity  the current connectivity state
 * @param {object|Map} [input.methods] payment_method_id -> method_type
 * @param {string} [input.localId]
 * @returns {Promise<object>} the committed local order
 * @throws {Error} with `code === "OFFLINE_NON_CASH_PAYMENT"` when the sale
 *         is not a cash sale.
 */
export async function commitOfflineSale(input = {}) {
  const { checkout = {}, connectivity = CONNECTIVITY_STATE.OFFLINE, methods = {} } = input;

  /* The rule is checked BEFORE anything is written: a refused sale must not
   * leave a half written local order behind. */
  assertOfflinePaymentsAllowed(checkout.payments || [], methods);

  return posStore.commitOfflineSale({
    localId: input.localId,
    clientRequestId: input.clientRequestId || checkout.client_request_id,
    checkout,
    totalMinor: checkout.totals?.total_minor ?? 0,
  });
}

/**
 * The sales of this terminal that the server has not seen yet.
 * @returns {Promise<object[]>}
 */
export function listOfflineSales() {
  return posStore.listOfflineSales();
}

/**
 * Queue a VOID_ORDER while offline (refund / cancel path).
 * @param {object} input {orderId, reasonId, username, operationId}
 * @returns {Promise<object>} the queued outbox row
 */
export async function commitOfflineVoid(input = {}) {
  const orderId = Number(input.orderId ?? input.order_id);
  if (!Number.isInteger(orderId) || orderId <= 0) {
    const error = new Error("A VOID_ORDER needs an order_id.");
    error.code = "INVALID_OPERATION";
    throw error;
  }
  return posStore.queueVoidOrder({
    orderId,
    reasonId: input.reasonId ?? input.reason_id ?? null,
    username: input.username ?? null,
    operationId: input.operationId,
  });
}

export async function commitOfflineVoidItem(input = {}) {
  return posStore.queueVoidOrderItem({
    orderId: Number(input.orderId ?? input.order_id),
    orderItemId: Number(input.orderItemId ?? input.order_item_id),
    reasonId: input.reasonId ?? input.reason_id ?? null,
    username: input.username ?? null,
    operationId: input.operationId,
  });
}

/**
 * The payment methods this terminal knows, as a lookup table.
 * @param {object[]} methods
 * @returns {Record<string,string>}
 */
export function toMethodLookup(methods) {
  const out = {};
  for (const method of methods || []) {
    if (!method || method.id === undefined) continue;
    out[String(method.id)] = String(method.method_type || "").toLowerCase();
  }
  return out;
}

export default { commitOfflineSale, listOfflineSales, toMethodLookup, commitOfflineVoid, commitOfflineVoidItem };
