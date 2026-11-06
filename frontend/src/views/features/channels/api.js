/**
 * API layer of the channels feature area (menus, waiter mode, kiosk mode,
 * branding, takeaway).
 *
 * Reads go through SWR, writes go through the shared ApiClient.
 */

import useSWR from "swr";
import ApiClient from "../../../helpers/ApiClient";

const fetcher = (url) => ApiClient.get(url).then((res) => res.data);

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
/* Menus                                                                        */
/* -------------------------------------------------------------------------- */

/** Every menu of the tenant. */
export function useMenus(params = {}) {
  const url = `/menus${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

/** The menus that are served right now. */
export function useActiveMenus(params = {}) {
  const url = `/menus/active${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

/** The dishes of a menu. */
export function useMenuItems(menuId) {
  const url = menuId ? `/menus/${menuId}/items` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

/** The channel extension of the POS bootstrap (menus, brand, switches). */
export function usePOSChannels(params = {}) {
  const url = `/menus/pos-init${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

/** The switches of the channels. */
export function useChannelSettings(params = {}) {
  const url = `/menus/channel-settings${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export const createMenu = (payload) => ApiClient.post("/menus", payload);
export const updateMenu = (id, payload) => ApiClient.patch(`/menus/${id}`, payload);
export const deleteMenu = (id) => ApiClient.delete(`/menus/${id}`);
export const addMenuItem = (menuId, payload) => ApiClient.post(`/menus/${menuId}/items`, payload);
export const updateMenuItem = (menuId, mappingId, payload) =>
  ApiClient.patch(`/menus/${menuId}/items/${mappingId}`, payload);
export const removeMenuItem = (menuId, menuItemId) =>
  ApiClient.delete(`/menus/${menuId}/items/${menuItemId}`);
export const saveChannelSettings = (payload) =>
  ApiClient.put("/menus/channel-settings", payload);

/* -------------------------------------------------------------------------- */
/* Takeaway                                                                     */
/* -------------------------------------------------------------------------- */

/** The takeaway menu and the packing charge. */
export function useTakeawayMenu(params = {}) {
  const url = `/menus/takeaway${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

/** The takeaway board. */
export function useTakeawayOrders(params = {}) {
  const url = `/menus/takeaway/orders${toQuery(params)}`;
  const { data, error, isLoading, mutate, url: boardUrl } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url: boardUrl };
}

/** Move a takeaway order along the board (new → preparing → ready → collected). */
export const updateTakeawayOrderState = (id, state) =>
  ApiClient.patch(`/menus/takeaway/orders/${id}/state`, { state });

/* -------------------------------------------------------------------------- */
/* Branding                                                                     */
/* -------------------------------------------------------------------------- */

/** The colour packs with their derived palette. */
export function useBrandPacks() {
  const { data, error, isLoading } = useSWR("/branding/packs", fetcher);
  return { data: data?.data || [], error, isLoading };
}

/** The branding of the tenant / outlet. */
export function useBranding(params = {}) {
  const url = `/branding${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export const saveBranding = (payload) => ApiClient.put("/branding", payload);
export const resetBranding = (params = {}) =>
  ApiClient.delete(`/branding${toQuery(params)}`);

/* -------------------------------------------------------------------------- */
/* Waiter mode                                                                  */
/* -------------------------------------------------------------------------- */

/** The bootstrap of the waiter screen. */
export function useWaiterBootstrap(params = {}) {
  const url = `/waiter/bootstrap${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

/** The tables of the waiter. */
export function useWaiterTables() {
  const { data, error, isLoading, mutate } = useSWR("/waiter/tables", fetcher);
  return { data: data?.data || [], error, isLoading, mutate };
}

/** The open checks of the waiter. */
export function useMyChecks() {
  const { data, error, isLoading, mutate } = useSWR("/waiter/checks", fetcher);
  return { data: data?.data || [], error, isLoading, mutate };
}

/** One check with its items. */
export function useCheck(id) {
  const url = id ? `/waiter/checks/${id}` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

/** The payment requests waiting at the counter. */
export function usePaymentRequests() {
  const { data, error, isLoading, mutate } = useSWR("/waiter/payment-requests", fetcher);
  return { data: data?.data || [], error, isLoading, mutate };
}

export const openCheck = (payload) => ApiClient.post("/waiter/checks", payload);
export const addCheckItems = (id, items) => ApiClient.post(`/waiter/checks/${id}/items`, { items });
export const sendCheckToKitchen = (id) => ApiClient.post(`/waiter/checks/${id}/send-to-kitchen`, {});
export const requestPayment = (id, note) =>
  ApiClient.post(`/waiter/checks/${id}/request-payment`, { note });
export const respondToPaymentRequest = (id, status) =>
  ApiClient.patch(`/waiter/payment-requests/${id}`, { status });

/* -------------------------------------------------------------------------- */
/* Kiosk mode                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Open a kiosk session. The kiosk is public: the code of the screen tells the
 * API which tenant it belongs to.
 */
export async function openKioskSession(kioskCode, deviceLabel = null) {
  const response = await ApiClient.post("/kiosk/session", {
    kiosk_code: kioskCode,
    device_label: deviceLabel,
  });
  return response.data?.data || null;
}

/** The menu of a kiosk session. */
export async function getKioskMenu(kioskToken, kioskCode) {
  const response = await ApiClient.get(`/kiosk/menu${toQuery({ kiosk_code: kioskCode })}`, {
    headers: { "X-Kiosk-Token": kioskToken },
  });
  return response.data?.data || null;
}

/** The price of a kiosk cart. */
export async function quoteKioskCart(kioskToken, kioskCode, items) {
  const response = await ApiClient.post(
    `/kiosk/quote${toQuery({ kiosk_code: kioskCode })}`,
    { items },
    { headers: { "X-Kiosk-Token": kioskToken } }
  );
  return response.data?.data || null;
}

/** Place the order of a kiosk session. */
export async function placeKioskOrder(kioskToken, kioskCode, payload) {
  const response = await ApiClient.post(
    `/kiosk/order${toQuery({ kiosk_code: kioskCode })}`,
    payload,
    { headers: { "X-Kiosk-Token": kioskToken } }
  );
  return response.data?.data || null;
}

/** Close a kiosk session. */
export async function endKioskSession(kioskToken, kioskCode) {
  const response = await ApiClient.post(
    `/kiosk/session/end${toQuery({ kiosk_code: kioskCode })}`,
    {},
    { headers: { "X-Kiosk-Token": kioskToken } }
  );
  return response.data?.data || null;
}
