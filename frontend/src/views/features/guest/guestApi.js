/**
 * Guest (QR) API client.
 *
 * Every call goes through the shared `helpers/ApiClient` so the language
 * parameter and the credentials handling stay in one place.
 *
 * The guest session token is stored per QR code AND per device: the cart and
 * the order history of a table survive a reload on this device, but two
 * devices scanning the same QR code do not share a session. The storage key is
 * derived from a random, per-browser device id so it cannot be guessed from
 * the QR value alone.
 */

import apiClient from "../../../helpers/ApiClient";

const SESSION_PREFIX = "RESTROPROSAAS__GUEST_SESSION__";
const DEVICE_ID_KEY = "RESTROPROSAAS__GUEST_DEVICE_ID";

let cachedDeviceId = null;

/**
 * A stable identifier for this browser/device. Kept in localStorage so it
 * survives reloads, but it is random and unrelated to any QR code.
 * @returns {string}
 */
export function getDeviceId() {
  if (cachedDeviceId) return cachedDeviceId;
  if (typeof window === "undefined") return "server";

  const generate = () =>
    typeof window.crypto?.randomUUID === "function"
      ? window.crypto.randomUUID()
      : `dev-${Date.now()}-${Math.random().toString(36).slice(2)}`;

  try {
    let id = window.localStorage.getItem(DEVICE_ID_KEY);
    if (!id) {
      id = generate();
      window.localStorage.setItem(DEVICE_ID_KEY, id);
    }
    cachedDeviceId = id;
  } catch (error) {
    /* storage disabled — fall back to a page-lifetime id */
    cachedDeviceId = generate();
  }
  return cachedDeviceId;
}

/**
 * Storage key for a guest session: scoped to this device, never just the QR.
 * @param {string} qrcode
 */
function sessionKey(qrcode) {
  return `${SESSION_PREFIX}${getDeviceId()}__${qrcode}`;
}

/**
 * Drop guest-session entries that are not scoped to this device (e.g. the old
 * QR-only keys). This prevents stale sessions from accumulating on a shared
 * device and removes the guessable legacy keys.
 */
function pruneForeignSessions() {
  if (typeof window === "undefined") return;
  const currentPrefix = `${SESSION_PREFIX}${getDeviceId()}__`;
  try {
    const storage = window.localStorage;
    const stale = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key && key.startsWith(SESSION_PREFIX) && !key.startsWith(currentPrefix)) {
        stale.push(key);
      }
    }
    stale.forEach((key) => storage.removeItem(key));
  } catch (error) {
    /* storage disabled — nothing to prune */
  }
}

/**
 * @param {string} qrcode
 * @returns {string|null}
 */
export function getStoredSessionToken(qrcode) {
  if (!qrcode) return null;
  try {
    return window.localStorage.getItem(sessionKey(qrcode));
  } catch (error) {
    return null;
  }
}

/**
 * @param {string} qrcode
 * @param {string} token
 */
export function storeSessionToken(qrcode, token) {
  if (!qrcode || !token) return;
  try {
    pruneForeignSessions();
    window.localStorage.setItem(sessionKey(qrcode), token);
  } catch (error) {
    /* storage disabled — the session simply won't survive a reload */
  }
}

/**
 * @param {string} qrcode
 */
export function clearStoredSessionToken(qrcode) {
  if (!qrcode) return;
  try {
    window.localStorage.removeItem(sessionKey(qrcode));
  } catch (error) {
    /* ignore */
  }
}

/**
 * @param {string|null} token
 * @param {object} [extra]
 */
function authHeaders(token, extra = {}) {
  const headers = { ...extra };
  if (token) headers["x-guest-session"] = token;
  // Propagate the device binding on every guest call so the server can
  // associate (and later enforce) the session against a single device.
  headers["x-guest-device-id"] = getDeviceId();
  return headers;
}

/**
 * The guest API is mounted at `/api/v1/guest`. When the API gateway does not
 * expose that mount yet, the same router is reachable through the QR router
 * (`/api/v1/qrmenu/guest`). The first call decides which one works.
 */
let guestBase = "/guest";

/**
 * Perform a guest API request, transparently falling back to the
 * compatibility mount when the primary mount is missing.
 * @param {Function} method
 * @param {string} path
 * @param {object} [config]
 */
async function guestRequest(method, path, config = {}) {
  const call = (base) => apiClient.request({ method, url: `${base}${path}`, ...config });

  try {
    return await call(guestBase);
  } catch (error) {
    const isNotFound = error?.response?.status === 404;
    const alternative = guestBase === "/guest" ? "/qrmenu/guest" : "/guest";
    if (!isNotFound) throw error;

    try {
      const response = await call(alternative);
      guestBase = alternative;
      return response;
    } catch (fallbackError) {
      throw error;
    }
  }
}

/**
 * @param {string} qrcode
 * @param {string} [tableId]
 * @param {string|{channel?:string, mode?:string}} [options] channel/mode to request (e.g. "takeaway")
 */
export async function fetchGuestMenu(qrcode, tableId, options) {
  const opts = typeof options === "string" ? { channel: options } : options || {};
  const query = new URLSearchParams();
  if (tableId) query.set("tableId", tableId);
  if (opts.channel) query.set("channel", opts.channel);
  const qs = query.toString();
  const url = `/qrmenu/${encodeURIComponent(qrcode)}${qs ? `?${qs}` : ""}`;
  const response = await apiClient.get(url, { headers: authHeaders(getStoredSessionToken(qrcode)) });
  if (response?.data?.session?.session_token) {
    storeSessionToken(qrcode, response.data.session.session_token);
  }
  return response.data;
}

/**
 * @param {string} qrcode
 */
export async function fetchGuestConfig(qrcode) {
  const response = await apiClient.get(`/qrmenu/${encodeURIComponent(qrcode)}/config`);
  return response.data;
}

/**
 * @param {string} qrcode
 * @param {{guest_name?:string, guest_phone?:string, device_id?:string}} [payload]
 */
export async function createGuestSession(qrcode, payload = {}) {
  // Bind the server-side session to this device (caller can still override).
  const body = { device_id: getDeviceId(), ...payload };
  const response = await apiClient.post(
    `/qrmenu/${encodeURIComponent(qrcode)}/session`,
    body,
    { headers: authHeaders(getStoredSessionToken(qrcode)) }
  );
  if (response?.data?.session?.session_token) {
    storeSessionToken(qrcode, response.data.session.session_token);
  }
  return response.data;
}

/**
 * Persist the cart server-side.
 * @param {string} qrcode
 * @param {string} token
 * @param {Array} items
 */
export async function saveGuestCart(qrcode, token, items) {
  const response = await guestRequest(
    "put",
    `/sessions/${encodeURIComponent(token)}/cart?qrcode=${encodeURIComponent(qrcode)}`,
    {
      data: { items },
      headers: authHeaders(token),
    }
  );
  return response.data;
}

/**
 * Price a cart on the server (no order is created).
 * @param {string} qrcode
 * @param {Array} items
 * @param {{channel?:string}} [options]
 */
export async function quoteCart(qrcode, items, options = {}) {
  const token = getStoredSessionToken(qrcode);
  const body = { items };
  if (options?.channel) body.channel = options.channel;
  const response = await apiClient.post(
    `/qrmenu/${encodeURIComponent(qrcode)}/quote`,
    body,
    { headers: authHeaders(token) }
  );
  return response.data;
}

/**
 * @param {string} qrcode
 * @param {Array} items
 * @param {{name?:string, phone?:string}} [customer]
 * @param {string} [idempotencyKey]
 * @param {{channel?:string, pickup_time?:string|null}} [options]
 */
export async function placeGuestOrder(qrcode, items, customer = {}, idempotencyKey, options = {}) {
  const token = getStoredSessionToken(qrcode);
  // An anonymous guest has no name/phone. Sending explicit nulls fails the
  // API's optional-string validation; omit absent fields instead.
  const cleanCustomer = Object.fromEntries(
    Object.entries(customer || {}).filter(
      ([, value]) => value !== null && value !== undefined && value !== ""
    )
  );
  const body = { items, customer: cleanCustomer };
  if (options?.channel) body.channel = options.channel;
  if (options?.pickup_time !== undefined && options?.pickup_time !== null && options?.pickup_time !== "") {
    body.pickup_time = options.pickup_time;
  }
  const response = await apiClient.post(
    `/qrmenu/${encodeURIComponent(qrcode)}/place-order`,
    body,
    {
      headers: authHeaders(token, idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    }
  );
  if (response?.data?.session_token) storeSessionToken(qrcode, response.data.session_token);
  return response.data;
}

/**
 * @param {string} qrcode
 * @param {number|string} orderId
 */
export async function fetchGuestOrder(qrcode, orderId) {
  const token = getStoredSessionToken(qrcode);
  const response = await guestRequest("get", `/orders/${encodeURIComponent(orderId)}?qrcode=${encodeURIComponent(qrcode)}`, {
    headers: authHeaders(token),
  });
  return response.data;
}

/**
 * @param {string} qrcode
 */
export async function fetchGuestOrders(qrcode) {
  const token = getStoredSessionToken(qrcode);
  const response = await guestRequest("get", `/orders?qrcode=${encodeURIComponent(qrcode)}`, {
    headers: authHeaders(token),
  });
  return response.data;
}

/**
 * @param {string} qrcode
 * @param {number|string} orderId
 * @param {string} [reason]
 */
export async function cancelGuestOrder(qrcode, orderId, reason) {
  const token = getStoredSessionToken(qrcode);
  const response = await guestRequest("post", `/orders/${encodeURIComponent(orderId)}/cancel?qrcode=${encodeURIComponent(qrcode)}`, {
    data: { reason },
    headers: authHeaders(token),
  });
  return response.data;
}

/**
 * @param {string} qrcode
 * @param {{note?:string, order_id?:number}} [payload]
 * @param {string} [idempotencyKey]
 */
export async function callWaiter(qrcode, payload = {}, idempotencyKey) {
  const token = getStoredSessionToken(qrcode);
  const response = await guestRequest("post", `/call-waiter?qrcode=${encodeURIComponent(qrcode)}`, {
    data: payload,
    headers: authHeaders(token, idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
  });
  return response.data;
}

/**
 * @param {string} qrcode
 * @param {number|string} tableId
 */
export async function fetchTableStatus(qrcode, tableId) {
  const response = await guestRequest("get", `/tables/${encodeURIComponent(tableId)}/status?qrcode=${encodeURIComponent(qrcode)}`);
  return response.data;
}

/**
 * @param {string} qrcode
 * @param {number|string} tableId
 * @param {string} pin
 */
export async function verifyTablePin(qrcode, tableId, pin) {
  const response = await guestRequest("post", `/tables/${encodeURIComponent(tableId)}/pin/verify?qrcode=${encodeURIComponent(qrcode)}`, {
    data: { pin },
    headers: authHeaders(getStoredSessionToken(qrcode)),
  });
  return response.data;
}

/**
 * @param {string} qrcode
 * @param {Array} items
 * @param {string} [idempotencyKey]
 */
export async function createCheckout(qrcode, items, idempotencyKey) {
  const token = getStoredSessionToken(qrcode);
  const response = await guestRequest("post", `/checkout?qrcode=${encodeURIComponent(qrcode)}`, {
    data: { items },
    headers: authHeaders(token, idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
  });
  return response.data;
}

/**
 * @param {string} qrcode
 * @param {string} checkoutToken
 */
export async function fetchCheckout(qrcode, checkoutToken) {
  const token = getStoredSessionToken(qrcode);
  const response = await guestRequest("get", `/checkout/${encodeURIComponent(checkoutToken)}?qrcode=${encodeURIComponent(qrcode)}`, {
    headers: authHeaders(token),
  });
  return response.data;
}

/**
 * @param {string} qrcode
 * @param {string} checkoutToken
 * @param {{payment_id?:string, signature?:string}} [payload]
 */
export async function confirmCheckout(qrcode, checkoutToken, payload = {}) {
  const token = getStoredSessionToken(qrcode);
  const response = await guestRequest("post", `/checkout/${encodeURIComponent(checkoutToken)}/confirm?qrcode=${encodeURIComponent(qrcode)}`, {
    data: payload,
    headers: authHeaders(token),
  });
  return response.data;
}

/**
 * @param {string} qrcode
 * @param {Array} items
 * @param {string} [idempotencyKey]
 */
export async function holdGuestOrder(qrcode, items, idempotencyKey) {
  const token = getStoredSessionToken(qrcode);
  const response = await guestRequest("post", `/holds?qrcode=${encodeURIComponent(qrcode)}`, {
    data: { items },
    headers: authHeaders(token, idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
  });
  return response.data;
}

/**
 * @param {string} qrcode
 */
export async function fetchHolds(qrcode) {
  const token = getStoredSessionToken(qrcode);
  const response = await guestRequest("get", `/holds?qrcode=${encodeURIComponent(qrcode)}`, {
    headers: authHeaders(token),
  });
  return response.data;
}

/**
 * Build a stable idempotency key for a client side action.
 * @param {string} prefix
 * @param {string} [seed]
 */
export function makeIdempotencyKey(prefix, seed) {
  const random =
    typeof window !== "undefined" && window.crypto?.randomUUID
      ? window.crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}:${seed || random}`;
}
