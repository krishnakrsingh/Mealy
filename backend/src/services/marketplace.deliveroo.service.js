/**
 * Deliveroo outbound adapter (marketplace 8.6).
 *
 * DOCUMENTED SCHEME — Deliveroo Restaurant Partner API:
 *   HTTP Basic auth with the partner client id and client secret, plus an
 *   HMAC-SHA256 signature of the raw body:
 *       Authorization: Basic base64("<client_id>:<client_secret>")
 *       X-Deliveroo-Signature: hex(HMAC_SHA256(secret, body))
 */

const crypto = require("crypto");

const AUTH_SCHEME = "basic+hmac-sha256-body";

const ENDPOINTS = Object.freeze({
  test: "/partner/v1/ping",
  catalogue: "/partner/v1/menu",
  orderAccept: "/partner/v1/orders/{external_order_id}/accept",
  orderReject: "/partner/v1/orders/{external_order_id}/reject",
  orderStatus: "/partner/v1/orders/{external_order_id}/advance",
});

const STATUS_MAP = Object.freeze({
  pending: "new",
  accepted: "accepted",
  preparing: "in_kitchen",
  rider_assigned: "ready",
  ready: "ready",
  on_the_way: "collected",
  delivered: "delivered",
  cancelled: "rejected",
});

function isConfigured(credentials) {
  return Boolean(credentials && credentials.base_url && credentials.api_key && credentials.api_secret);
}

/**
 * The signed headers of a call.
 * @param {{credentials:object, method?:string, path?:string, body?:*}} input
 * @returns {object}
 */
function buildAuthHeaders({ credentials, body }) {
  const raw = typeof body === "string" ? body : body === undefined || body === null ? "" : JSON.stringify(body);
  const basic = Buffer.from(`${credentials.api_key}:${credentials.api_secret}`, "utf8").toString("base64");
  const signature = crypto
    .createHmac("sha256", credentials.api_secret)
    .update(raw, "utf8")
    .digest("hex");
  return {
    Authorization: `Basic ${basic}`,
    "X-Deliveroo-Signature": signature,
  };
}

/** @param {Array<object>} items */
function buildCataloguePayload(items = []) {
  return {
    menu: {
      sections: [
        {
          name: "Menu",
          items: items.map((item) => ({
            item_id: item.provider_item_id,
            external_id: String(item.menu_item_id),
            name: item.title,
            description: item.description || undefined,
            base_price: Math.round(Number(item.price || 0) * 100),
            image_url: item.image || undefined,
            is_available: item.is_available !== 0 && item.is_available !== false,
          })),
        },
      ],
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
  if (eventType === "catalogue_push" || eventType === "availability_push") return ENDPOINTS.catalogue;
  if (eventType === "order_accept") return ENDPOINTS.orderAccept.replace("{external_order_id}", id);
  if (eventType === "order_reject") return ENDPOINTS.orderReject.replace("{external_order_id}", id);
  return ENDPOINTS.orderStatus.replace("{external_order_id}", id);
}

/**
 * One outbound call against the Deliveroo partner API.
 * @param {{eventType:string, payload:object, credentials:object, http:Function}} input
 */
async function execute({ eventType, payload = {}, credentials, http }) {
  const path = endpointFor(eventType, payload);
  const body = eventType === "order_status"
    ? { to_state: payload.provider_status }
    : eventType === "order_reject"
      ? { reason: payload.reason || "rejected by the restaurant" }
      : eventType === "availability_push"
        ? { item_id: payload.provider_item_id, is_available: payload.is_available !== false }
        : eventType === "catalogue_push"
          ? payload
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
      error: `Deliveroo answered ${response.status || "no response"}`,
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
  PROVIDER: "deliveroo",
  AUTH_SCHEME,
  AUTH_SCHEME_DOC: "Basic auth + X-Deliveroo-Signature hex(HMAC_SHA256(secret, body)) — Deliveroo Partner API",
  ENDPOINTS,
  STATUS_MAP,
  isConfigured,
  buildAuthHeaders,
  buildCataloguePayload,
  mapOutboundStatus,
  describeRequest,
  execute,
};
