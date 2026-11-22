/**
 * API layer of the customer portal.
 *
 * The customer portal is a SEPARATE surface from the staff app, so it never
 * sends the staff cookies (`withCredentials` stays off), so a stale staff
 * session can never shadow the customer token.
 *
 * Reads go through SWR, writes go through the shared client.
 */

import useSWR from "swr";
import ApiClient from "../../../helpers/ApiClient";

/** Where the customer session is kept in the browser. */
export const CUSTOMER_TOKEN_KEY = "restropro_customer_token";
export const CUSTOMER_REFRESH_KEY = "restropro_customer_refresh";
export const CUSTOMER_TENANT_KEY = "restropro_customer_tenant";

/** Prefix shared by every customer-portal storage key (used for full cleanup). */
const CUSTOMER_STORAGE_PREFIX = "restropro_";

/**
 * Remove any refresh token left behind by an older build. The refresh token is
 * long-lived and must never live in script-readable storage.
 */
function purgePersistedRefreshToken() {
  try {
    window.localStorage.removeItem(CUSTOMER_REFRESH_KEY);
  } catch (error) {
    /* storage is not available */
  }
}

/**
 * Read the stored customer session.
 *
 * The refresh token is intentionally never surfaced: it is not persisted, so
 * only the short-lived access token (needed to survive a reload) and the
 * tenant id are returned.
 */
export function readSession() {
  purgePersistedRefreshToken();
  try {
    return {
      token: window.localStorage.getItem(CUSTOMER_TOKEN_KEY),
      refreshToken: null,
      tenantId: Number(window.localStorage.getItem(CUSTOMER_TENANT_KEY)) || null,
    };
  } catch (error) {
    return { token: null, refreshToken: null, tenantId: null };
  }
}

/**
 * Store the customer session.
 *
 * Only the short-lived access token and tenant id are persisted so the portal
 * survives a reload. The long-lived refresh token is deliberately discarded:
 * keeping it in script-readable storage would let any XSS take over the account.
 */
export function writeSession({ access_token, tenantId }) {
  purgePersistedRefreshToken();
  try {
    if (access_token) window.localStorage.setItem(CUSTOMER_TOKEN_KEY, access_token);
    if (tenantId) window.localStorage.setItem(CUSTOMER_TENANT_KEY, String(tenantId));
  } catch (error) {
    /* storage is not available — the session simply does not survive a reload */
  }
}

/**
 * Forget the customer session.
 *
 * Clears every `restropro_*` key, not just the three known ones, so stale or
 * legacy customer credentials cannot survive a sign-out on a shared device.
 */
export function clearSession() {
  try {
    const storage = window.localStorage;
    const stale = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key && key.startsWith(CUSTOMER_STORAGE_PREFIX)) stale.push(key);
    }
    stale.forEach((key) => storage.removeItem(key));
  } catch (error) {
    /* nothing to do */
  }
}

/**
 * The client of the customer portal (a wrapper over the shared client).
 *
 * `withCredentials` is deliberately OFF: the portal must not send the staff
 * session cookie of the dashboard. The customer token is sent in the
 * `Authorization` header.
 */
function customerRequest(method, url, payload, config = {}) {
  const { token } = readSession();
  return ApiClient.request({
    ...config,
    method,
    url,
    data: payload,
    withCredentials: false,
    skipCsrf: true,
    headers: {
      ...(config.headers || {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
}

export const customerClient = {
  get: (url, config) => customerRequest("get", url, undefined, config),
  post: (url, payload, config) => customerRequest("post", url, payload, config),
  put: (url, payload, config) => customerRequest("put", url, payload, config),
  patch: (url, payload, config) => customerRequest("patch", url, payload, config),
  delete: (url, config) => customerRequest("delete", url, undefined, config),
};

const fetcher = (url) => customerClient.get(url).then((res) => res.data);

/** Build a query string, skipping the empty values. */
export function toQuery(params = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    search.append(key, String(value));
  }
  const query = search.toString();
  return query ? `?${query}` : "";
}

/* -------------------------------------------------------------------------- */
/* Account                                                                      */
/* -------------------------------------------------------------------------- */

export const register = (payload) => customerClient.post("/customer-accounts/register", payload);
export const login = (payload) => customerClient.post("/customer-accounts/login", payload);
export const logout = (payload) => customerClient.post("/customer-accounts/logout", payload);
export const refresh = (payload) => customerClient.post("/customer-accounts/refresh", payload);
export const verifyEmail = (payload) => customerClient.post("/customer-accounts/verify-email", payload);
export const resendVerification = (payload) =>
  customerClient.post("/customer-accounts/resend-verification", payload);
export const requestPasswordReset = (payload) =>
  customerClient.post("/customer-accounts/password-reset/request", payload);
export const resetPassword = (payload) =>
  customerClient.post("/customer-accounts/password-reset/confirm", payload);

export function useAccount() {
  const { token } = readSession();
  const url = token ? "/customer-accounts/me" : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data?.account || null, error, isLoading, mutate, url };
}

/* -------------------------------------------------------------------------- */
/* The portal                                                                   */
/* -------------------------------------------------------------------------- */

export function usePortalProfile() {
  const { token } = readSession();
  const url = token ? "/customer-accounts/portal/profile" : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export function useOrders(params = {}) {
  const { token } = readSession();
  const url = token ? `/customer-accounts/portal/orders${toQuery(params)}` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return {
    data: data?.data?.orders || [],
    pagination: data?.pagination || null,
    error,
    isLoading,
    mutate,
    url,
  };
}

export function useOrder(orderId) {
  const { token } = readSession();
  const url = token && orderId ? `/customer-accounts/portal/orders/${orderId}` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data?.order || null, error, isLoading, mutate, url };
}

export function useGiftCards() {
  const { token } = readSession();
  const url = token ? "/customer-accounts/portal/gift-cards" : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data?.gift_cards || [], error, isLoading, mutate, url };
}

export function useFavourites() {
  const { token } = readSession();
  const url = token ? "/customer-accounts/portal/favourites" : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data?.favourites || [], error, isLoading, mutate, url };
}

export function useReservations() {
  const { token } = readSession();
  const url = token ? "/customer-accounts/portal/reservations" : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data?.reservations || [], error, isLoading, mutate, url };
}

export const updateProfile = (payload) => customerClient.patch("/customer-accounts/me", payload);
export const changePassword = (payload) => customerClient.post("/customer-accounts/me/password", payload);
export const deleteAccount = () => customerClient.delete("/customer-accounts/me");
export const addFavourite = (menuItemId) =>
  customerClient.post("/customer-accounts/portal/favourites", { menu_item_id: menuItemId });
export const removeFavourite = (menuItemId) =>
  customerClient.delete(`/customer-accounts/portal/favourites/${menuItemId}`);
export const createReceiptLink = (orderId) =>
  customerClient.post(`/customer-accounts/portal/orders/${orderId}/receipt-link`, {});

/* -------------------------------------------------------------------------- */
/* The wallet                                                                   */
/* -------------------------------------------------------------------------- */

export function useWalletStatus() {
  const { token } = readSession();
  const url = token ? "/wallet/status" : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export const createApplePass = () => customerClient.post("/wallet/apple/pass", {});
export const createGoogleWalletObject = () => customerClient.post("/wallet/google/object", {});
export const registerDeviceToken = (payload) => customerClient.post("/wallet/device-token", payload);
export const refreshWallet = () => customerClient.post("/wallet/refresh", {});

/* -------------------------------------------------------------------------- */
/* The customer-facing display (public)                                        */
/* -------------------------------------------------------------------------- */

/**
 * The board of the customer-facing display.
 *
 * The endpoint is public: it carries the token number and the state only.
 */
export function useDisplayBoard(outletId, options = {}) {
  const query = toQuery({
    menu_url: options.menu_url,
    timezone: options.timezone,
  });
  const url = outletId ? `/display/${outletId}${query}` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher, {
    refreshInterval: options.refreshInterval ?? 5000,
    revalidateOnFocus: false,
  });
  return { data: data?.data || null, error, isLoading, mutate, url };
}
