/**
 * Glovo outbound adapter (marketplace 8.6).
 *
 * DOCUMENTED SCHEME — Glovo Partner API:
 *   HMAC-SHA256 (hex) over the exact string `METHOD + PATH + BODY` with the
 *   restaurant secret, sent as the Authorization header:
 *       Authorization: HMAC <signature>
 *   The signature is validated with a 5 minute tolerance window on the Glovo
 *   side, so the call carries no separate timestamp.
 */

const crypto = require("crypto");

const AUTH_SCHEME = "hmac-sha256-method-path-body";

const ENDPOINTS = Object.freeze({
  test: "/stores/",
  catalogue: "/menus/",
  availability: "/menus/products/{provider_item_id}/availability/",
  orderAccept: "/orders/{external_order_id}/accept/",
  orderReject: "/orders/{external_order_id}/reject/",
  orderStatus: "/orders/{external_order_id}/status/",
});

const STATUS_MAP = Object.freeze({
  pending: "PLACED",
  accepted: "ACCEPTED",
  preparing: "PREPARING",
  rider_assigned: "READY_FOR_PICKUP",
  ready: "READY_FOR_PICKUP",
  on_the_way: "PICKED_UP",
  delivered: "DELIVERED",
  cancelled: "REJECTED",
});

function isConfigured(credentials) {
  return Boolean(credentials && credentials.base_url && credentials.api_key && credentials.api_secret);
}

/**
 * The HMAC Authorization header of a call.
 * @param {{credentials:object, method?:string, path?:string, body?:*}} input
 * @returns {object}
 */
function buildAuthHeaders({ credentials, method = "GET", path = "", body }) {
  const raw = typeof body === "string" ? body : body === undefined || body === null ? "" : JSON.stringify(body);
  const signature = crypto
    .createHmac("sha256", credentials.api_secret)
    .update(`${String(method).toUpperCase()}${path}${raw}`, "utf8")
    .digest("hex");
  return { Authorization: `HMAC ${signature}`, "X-Glovo-Store": credentials.api_key };
}

/** @param {Array<object>} items */
function buildCataloguePayload(items = []) {
  return {
    menu: {
      products: items.map((item) => ({
        id: item.provider_item_id,
        external_id: String(item.menu_item_id),
        name: item.title,
        description: item.description || undefined,
        price: Math.round(Number(item.price || 0) * 100),
        image_urls: item.image ? [item.image] : undefined,
        is_available: item.is_available !== 0 && item.is_available !== false,
      })),
    },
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
  if (eventType === "catalogue_push") return ENDPOINTS.catalogue;
  if (eventType === "availability_push") {
    return ENDPOINTS.availability.replace("{provider_item_id}", encodeURIComponent(String(payload.provider_item_id || "")));
  }
  if (eventType === "order_accept") return ENDPOINTS.orderAccept.replace("{external_order_id}", id);
  if (eventType === "order_reject") return ENDPOINTS.orderReject.replace("{external_order_id}", id);
  return ENDPOINTS.orderStatus.replace("{external_order_id}", id);
}

/**
 * One outbound call against the Glovo Partner API.
 * @param {{eventType:string, payload:object, credentials:object, http:Function}} input
 */
async function execute({ eventType, payload = {}, credentials, http }) {
  const path = endpointFor(eventType, payload);
  const method = eventType === "test_connection" ? "GET" : "POST";
  const body = eventType === "order_status"
    ? { status: payload.provider_status }
    : eventType === "order_reject"
      ? { reason: payload.reason || "rejected by the restaurant" }
      : eventType === "availability_push"
        ? { is_available: payload.is_available !== false }
        : eventType === "catalogue_push"
          ? payload
          : undefined;

  const response = await http({
    url: `${credentials.base_url}${path}`,
    options: {
      method,
      headers: buildAuthHeaders({ credentials, method, path, body }),
      body,
      timeoutMs: credentials.timeout_ms,
    },
  });

  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      code: response.status === 401 || response.status === 403 ? "PROVIDER_UNAUTHORIZED" : "PROVIDER_CALL_FAILED",
      error: `Glovo answered ${response.status || "no response"}`,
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
  PROVIDER: "glovo",
  AUTH_SCHEME,
  AUTH_SCHEME_DOC: "Authorization: HMAC hex(HMAC_SHA256(secret, METHOD+PATH+BODY)) — Glovo Partner API",
  ENDPOINTS,
  STATUS_MAP,
  isConfigured,
  buildAuthHeaders,
  buildCataloguePayload,
  mapOutboundStatus,
  describeRequest,
  execute,
};
