/**
 * Zomato outbound adapter (marketplace 8.6).
 *
 * DOCUMENTED SCHEME — Zomato Partner Platform:
 *   HTTP Basic auth with the partner key and secret:
 *       Authorization: Basic base64("<api_key>:<api_secret>")
 *   The catalogue is PUT to the partner menu endpoint; the order status is
 *   POSTed to the order lifecycle endpoint of the partner order id.
 */

const AUTH_SCHEME = "basic";

const ENDPOINTS = Object.freeze({
  test: "/partner/v1/ping",
  catalogue: "/partner/v1/menu",
  orderAccept: "/partner/v1/orders/{external_order_id}/accept",
  orderReject: "/partner/v1/orders/{external_order_id}/reject",
  orderStatus: "/partner/v1/orders/{external_order_id}/status",
});

/** The provider statuses this API understands (documented lifecycle). */
const STATUS_MAP = Object.freeze({
  pending: "PLACED",
  accepted: "ACCEPTED",
  preparing: "PREPARING",
  rider_assigned: "PREPARING",
  ready: "READY",
  on_the_way: "PICKED_UP",
  delivered: "DELIVERED",
  cancelled: "REJECTED",
});

function isConfigured(credentials) {
  return Boolean(credentials && credentials.base_url && credentials.api_key);
}

/**
 * The Basic auth header of a call.
 * @param {{credentials:object, method?:string, path?:string, body?:*}} input
 * @returns {object}
 */
function buildAuthHeaders({ credentials }) {
  const token = Buffer.from(
    `${credentials.api_key}:${credentials.api_secret || ""}`,
    "utf8"
  ).toString("base64");
  return { Authorization: `Basic ${token}` };
}

/**
 * The catalogue payload of the partner menu API.
 * @param {Array<object>} items
 * @returns {object}
 */
function buildCataloguePayload(items = []) {
  return {
    menu: {
      categories: [{ name: "Menu", items: items.map((item) => ({
        item_id: item.provider_item_id,
        ref_id: String(item.menu_item_id),
        name: item.title,
        description: item.description || undefined,
        price: Number(item.price || 0),
        image_url: item.image || undefined,
        is_available: item.is_available !== 0 && item.is_available !== false,
      })) }],
    },
  };
}

/** @param {string} status local status */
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
 * One outbound call against the Zomato partner API.
 * @param {{eventType:string, payload:object, credentials:object, http:Function}} input
 */
async function execute({ eventType, payload = {}, credentials, http }) {
  const path = endpointFor(eventType, payload);
  const body = eventType === "order_status"
    ? { status: payload.provider_status }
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
      headers: buildAuthHeaders({ credentials }),
      body,
      timeoutMs: credentials.timeout_ms,
    },
  });

  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      code: response.status === 401 || response.status === 403 ? "PROVIDER_UNAUTHORIZED" : "PROVIDER_CALL_FAILED",
      error: `Zomato answered ${response.status || "no response"}`,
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
  PROVIDER: "zomato",
  AUTH_SCHEME,
  AUTH_SCHEME_DOC: "Authorization: Basic base64(api_key:api_secret) — Zomato Partner Platform",
  ENDPOINTS,
  STATUS_MAP,
  isConfigured,
  buildAuthHeaders,
  buildCataloguePayload,
  mapOutboundStatus,
  describeRequest,
  execute,
};
