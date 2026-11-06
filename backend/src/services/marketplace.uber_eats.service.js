/**
 * Uber Eats outbound adapter (marketplace 8.6).
 *
 * DOCUMENTED SCHEME — Uber Eats Orders API:
 *   OAuth2 client credentials. The partner calls the identity token endpoint
 *   with Basic auth (client id : client secret) and `grant_type=client_credentials`,
 *   then every API call carries
 *       Authorization: Bearer <access_token>
 *   The order state is PUT to the order state endpoint of the order uuid.
 */

const AUTH_SCHEME = "oauth2-client-credentials";

const ENDPOINTS = Object.freeze({
  token: "/oauth/v2/token",
  test: "/v1/eats/orders",
  catalogue: "/v2/eats/menu",
  orderAccept: "/v1/eats/orders/{external_order_id}/accept_pos_order",
  orderReject: "/v1/eats/orders/{external_order_id}/deny_pos_order",
  orderStatus: "/v1/eats/orders/{external_order_id}/status",
});

/** Uber Eats order lifecycle (documented). */
const STATUS_MAP = Object.freeze({
  pending: "PLACED",
  accepted: "ACCEPTED",
  preparing: "PREPARING",
  rider_assigned: "PREPARING",
  ready: "READY_FOR_PICKUP",
  on_the_way: "PICKED_UP",
  delivered: "DELIVERED",
  cancelled: "DENIED",
});

function isConfigured(credentials) {
  return Boolean(credentials && credentials.base_url && credentials.api_key && credentials.api_secret);
}

/**
 * The bearer token request of the OAuth2 client credentials flow.
 * @param {{credentials:object, timestamp?:number}} input
 * @returns {{url:string, options:object}}
 */
function buildTokenRequest({ credentials }) {
  const basic = Buffer.from(`${credentials.api_key}:${credentials.api_secret}`, "utf8").toString("base64");
  return {
    url: `${credentials.base_url}${ENDPOINTS.token}`,
    options: {
      method: "POST",
      headers: {
        Authorization: `Basic ${basic}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials&scope=eats.orders.read eats.orders.write eats.store.write",
    },
  };
}

/**
 * The bearer headers of an API call (the token comes from buildTokenRequest).
 * @param {{credentials:object, accessToken:string}} input
 */
function buildAuthHeaders({ accessToken }) {
  return { Authorization: `Bearer ${accessToken}` };
}

/** @param {Array<object>} items */
function buildCataloguePayload(items = []) {
  return {
    menus: [
      {
        title: "Menu",
        items: items.map((item) => ({
          id: item.provider_item_id,
          external_data: String(item.menu_item_id),
          title: item.title,
          description: item.description || undefined,
          price_info: { base_price: Math.round(Number(item.price || 0) * 100) },
          image_url: item.image || undefined,
          is_available: item.is_available !== 0 && item.is_available !== false,
        })),
      },
    ],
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
 * One outbound call against the Uber Eats Orders API.
 * @param {{eventType:string, payload:object, credentials:object, http:Function}} input
 */
async function execute({ eventType, payload = {}, credentials, http }) {
  const tokenResponse = await http({
    url: buildTokenRequest({ credentials }).url,
    options: buildTokenRequest({ credentials }).options,
  });
  if (!tokenResponse.ok || !tokenResponse.body?.access_token) {
    return {
      ok: false,
      status: tokenResponse.status,
      code: "PROVIDER_TOKEN_FAILED",
      error: "The Uber Eats OAuth2 token endpoint did not issue a token",
      body: tokenResponse.body,
    };
  }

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
      headers: buildAuthHeaders({ accessToken: tokenResponse.body.access_token }),
      body,
      timeoutMs: credentials.timeout_ms,
    },
  });

  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      code: response.status === 401 || response.status === 403 ? "PROVIDER_UNAUTHORIZED" : "PROVIDER_CALL_FAILED",
      error: `Uber Eats answered ${response.status || "no response"}`,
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
  PROVIDER: "uber_eats",
  AUTH_SCHEME,
  AUTH_SCHEME_DOC: "OAuth2 client credentials -> Authorization: Bearer <token> — Uber Eats Orders API",
  ENDPOINTS,
  STATUS_MAP,
  isConfigured,
  buildTokenRequest,
  buildAuthHeaders,
  buildCataloguePayload,
  mapOutboundStatus,
  describeRequest,
  execute,
};
