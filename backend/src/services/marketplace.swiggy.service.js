/**
 * Swiggy outbound adapter (marketplace 8.6).
 *
 * DOCUMENTED SCHEME — Swiggy Partner Platform:
 *   HMAC-SHA256 over `${timestamp}.${body}` with the partner secret — the same
 *   canonical form Swiggy uses for its webhooks — sent as
 *       X-Swiggy-Timestamp: <unix seconds>
 *       X-Swiggy-Signature: <hex hmac>
 *   plus the partner id header.
 */

const crypto = require("crypto");

const AUTH_SCHEME = "hmac-sha256";

const ENDPOINTS = Object.freeze({
  test: "/partner/v1/ping",
  catalogue: "/partner/v1/menu",
  orderAccept: "/partner/v1/order/{external_order_id}/accept",
  orderReject: "/partner/v1/order/{external_order_id}/reject",
  orderStatus: "/partner/v1/order/{external_order_id}/state",
});

const STATUS_MAP = Object.freeze({
  pending: "PLACED",
  accepted: "ACCEPTED",
  preparing: "PREPARING",
  rider_assigned: "READY",
  ready: "READY",
  on_the_way: "DISPATCHED",
  delivered: "DELIVERED",
  cancelled: "REJECTED",
});

function isConfigured(credentials) {
  return Boolean(credentials && credentials.base_url && credentials.api_key && credentials.api_secret);
}

/**
 * The signed headers of a call.
 * @param {{credentials:object, method?:string, path?:string, body?:*, timestamp?:number}} input
 * @returns {object}
 */
function buildAuthHeaders({ credentials, body, timestamp = Math.floor(Date.now() / 1000) }) {
  const raw = typeof body === "string" ? body : body === undefined || body === null ? "" : JSON.stringify(body);
  const signature = crypto
    .createHmac("sha256", credentials.api_secret)
    .update(`${timestamp}.${raw}`, "utf8")
    .digest("hex");
  return {
    "X-Swiggy-Timestamp": String(timestamp),
    "X-Swiggy-Signature": signature,
    "X-Partner-Id": credentials.api_key,
  };
}

/** @param {Array<object>} items */
function buildCataloguePayload(items = []) {
  return {
    restaurant_id: undefined,
    items: items.map((item) => ({
      item_id: item.provider_item_id,
      external_item_id: String(item.menu_item_id),
      name: item.title,
      description: item.description || undefined,
      price: Number(item.price || 0),
      image_url: item.image || undefined,
      in_stock: item.is_available !== 0 && item.is_available !== false,
    })),
  };
}

/** @param {string} status */
function mapOutboundStatus(status) {
  return STATUS_MAP[String(status || "").toLowerCase()] || null;
}

/** @param {string} eventType */
function endpointFor(eventType, payload = {}) {
  const id = encodeURIComponent(String(payload.external_order_id || ""));
  if (eventType === "test_connection") return ENDPOINTS.test;
  if (eventType === "catalogue_push" || eventType === "availability_push") return ENDPOINTS.catalogue;
  if (eventType === "order_accept") return ENDPOINTS.orderAccept.replace("{external_order_id}", id);
  if (eventType === "order_reject") return ENDPOINTS.orderReject.replace("{external_order_id}", id);
  return ENDPOINTS.orderStatus.replace("{external_order_id}", id);
}

/**
 * One outbound call against the Swiggy partner API.
 * @param {{eventType:string, payload:object, credentials:object, http:Function}} input
 */
async function execute({ eventType, payload = {}, credentials, http }) {
  const path = endpointFor(eventType, payload);
  const body = eventType === "order_status"
    ? { state: payload.provider_status }
    : eventType === "order_reject"
      ? { reason: payload.reason || "rejected by the restaurant" }
      : eventType === "availability_push"
        ? { item_id: payload.provider_item_id, in_stock: payload.is_available !== false }
        : eventType === "catalogue_push"
          ? { ...payload, restaurant_id: credentials.api_key }
          : undefined;

  const response = await http({
    url: `${credentials.base_url}${path}`,
    options: {
      method: eventType === "test_connection" ? "GET" : eventType === "catalogue_push" ? "PUT" : "POST",
      headers: buildAuthHeaders({ credentials, body }),
      body,
      timeoutMs: credentials.timeout_ms,
    },
  });

  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      code: response.status === 401 || response.status === 403 ? "PROVIDER_UNAUTHORIZED" : "PROVIDER_CALL_FAILED",
      error: `Swiggy answered ${response.status || "no response"}`,
      body: response.body,
    };
  }
  return { ok: true, status: response.status, body: response.body };
}

/** @param {string} eventType */
function describeRequest(eventType, payload = {}) {
  return `${eventType} ${endpointFor(eventType, payload)}`;
}

module.exports = {
  PROVIDER: "swiggy",
  AUTH_SCHEME,
  AUTH_SCHEME_DOC: "HMAC-SHA256(secret, `${timestamp}.${body}`) in X-Swiggy-Signature — Swiggy Partner Platform",
  ENDPOINTS,
  STATUS_MAP,
  isConfigured,
  buildAuthHeaders,
  buildCataloguePayload,
  mapOutboundStatus,
  describeRequest,
  execute,
};
