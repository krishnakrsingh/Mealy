/**
 * Offline refund / void path (pure helpers, no IndexedDB).
 *
 * The backend sync protocol already accepts VOID_ORDER / VOID_ORDER_ITEM
 * operations (see backend src/services/sync.service.js). An offline void is
 * queued exactly like an offline sale — as an outbox row — and reconciled on
 * reconnect by the normal push path. If the order was never synced, or the
 * server refuses the void, it surfaces as a conflict for the operator.
 */

import { nextSequence } from "./outbox";

export const VOID_OPERATION_TYPES = Object.freeze({
  VOID_ORDER: "VOID_ORDER",
  VOID_ORDER_ITEM: "VOID_ORDER_ITEM",
});

/**
 * Build a VOID_ORDER outbox row.
 * @param {object} input {operationId, orderId, reasonId, username, rows}
 * @returns {object}
 */
export function buildVoidOrderOperation(input = {}) {
  const orderId = Number(input.orderId);
  if (!Number.isInteger(orderId) || orderId <= 0) {
    const error = new Error("A VOID_ORDER needs an order_id.");
    error.code = "INVALID_OPERATION";
    throw error;
  }
  const now = input.now ?? Date.now();
  const operationId = input.operationId || `void-${orderId}-${now}`;
  return {
    operation_id: operationId,
    operation_type: VOID_OPERATION_TYPES.VOID_ORDER,
    aggregate_type: "order",
    aggregate_id: orderId,
    sequence: nextSequence(input.rows || []),
    offline: true,
    status: "pending",
    attempts: 0,
    next_attempt_at: now,
    created_at: now,
    payload: {
      client_request_id: operationId,
      order_id: orderId,
      reason_id: input.reasonId ?? input.reason_id ?? null,
      username: input.username ?? null,
    },
  };
}

/**
 * Build a VOID_ORDER_ITEM outbox row.
 * @param {object} input {operationId, orderId, orderItemId, reasonId, username, rows}
 * @returns {object}
 */
export function buildVoidOrderItemOperation(input = {}) {
  const orderId = Number(input.orderId);
  const orderItemId = Number(input.orderItemId);
  if (!Number.isInteger(orderId) || orderId <= 0 || !Number.isInteger(orderItemId) || orderItemId <= 0) {
    const error = new Error("A VOID_ORDER_ITEM needs an order_id and an order_item_id.");
    error.code = "INVALID_OPERATION";
    throw error;
  }
  const now = input.now ?? Date.now();
  const operationId = input.operationId || `void-item-${orderId}-${orderItemId}-${now}`;
  return {
    operation_id: operationId,
    operation_type: VOID_OPERATION_TYPES.VOID_ORDER_ITEM,
    aggregate_type: "order",
    aggregate_id: orderId,
    sequence: nextSequence(input.rows || []),
    offline: true,
    status: "pending",
    attempts: 0,
    next_attempt_at: now,
    created_at: now,
    payload: {
      client_request_id: operationId,
      order_id: orderId,
      order_item_id: orderItemId,
      reason_id: input.reasonId ?? input.reason_id ?? null,
      username: input.username ?? null,
    },
  };
}

export default { VOID_OPERATION_TYPES, buildVoidOrderOperation, buildVoidOrderItemOperation };
