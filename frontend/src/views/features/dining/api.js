/**
 * API layer of the dining feature area (floors, tables, reservations,
 * waitlist, loyalty, gift cards, delivery, couriers, aggregators).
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
/* Floors                                                                        */
/* -------------------------------------------------------------------------- */

export function useFloors(params = {}) {
  const url = `/floors${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export const createFloor = (payload) => ApiClient.post("/floors", payload);
export const updateFloor = (id, payload) => ApiClient.put(`/floors/${id}`, payload);
export const deleteFloor = (id) => ApiClient.delete(`/floors/${id}`);
export const reorderFloors = (floorIds) => ApiClient.put("/floors/order", { floor_ids: floorIds });

/* -------------------------------------------------------------------------- */
/* Tables                                                                        */
/* -------------------------------------------------------------------------- */

export function useTables(params = {}) {
  const url = `/tables${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useTable(id) {
  const url = id ? `/tables/${id}` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export function useFloorLayout(floorId) {
  const url = floorId ? `/tables/floors/${floorId}/layout` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export function useFloorWaiters(floorId) {
  const url = floorId ? `/tables/floors/${floorId}/waiters` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export const createTable = (payload) => ApiClient.post("/tables", payload);
export const updateTable = (id, payload) => ApiClient.put(`/tables/${id}`, payload);
export const deleteTable = (id) => ApiClient.delete(`/tables/${id}`);
export const setTableStatus = (id, status, options = {}) =>
  ApiClient.patch(`/tables/${id}/status`, { status, ...options });
export const clearTableStatusOverride = (id) =>
  ApiClient.delete(`/tables/${id}/status-override`);
export const assignWaiter = (id, assignedWaiter) =>
  ApiClient.post(`/tables/${id}/waiter`, { assigned_waiter: assignedWaiter });
export const saveFloorLayout = (floorId, tables) =>
  ApiClient.put(`/tables/floors/${floorId}/layout`, { tables });
export const setFloorWaiters = (floorId, waiters) =>
  ApiClient.put(`/tables/floors/${floorId}/waiters`, { waiters });
export const recomputeTableStatuses = () => ApiClient.post("/tables/recompute-status", {});
export const generateTableQr = (id) => ApiClient.post(`/tables/${id}/qr`, {});
export const rotateTableQr = (id) => ApiClient.post(`/tables/${id}/qr/rotate`, {});
export const setTablePin = (id, pin, ttlMinutes) =>
  ApiClient.post(`/tables/${id}/pin`, { pin, ttl_minutes: ttlMinutes });
export const clearTablePin = (id) => ApiClient.delete(`/tables/${id}/pin`);
export const activateTable = (id) => ApiClient.post(`/tables/${id}/activate`, {});
export const closeTable = (id) => ApiClient.post(`/tables/${id}/close`, {});

/* --- table groups --- */

export function useTableGroups() {
  const url = "/tables/groups";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export const createTableGroup = (payload) => ApiClient.post("/tables/groups", payload);
export const deleteTableGroup = (id) => ApiClient.delete(`/tables/groups/${id}`);
export const mergeTables = (payload) => ApiClient.post("/tables/groups/merge", payload);
export const splitTable = (payload) => ApiClient.post("/tables/groups/split", payload);
export const transferOrders = (payload) => ApiClient.post("/tables/groups/transfer", payload);

/* -------------------------------------------------------------------------- */
/* Reservations                                                                  */
/* -------------------------------------------------------------------------- */

export function useReservations(params = {}) {
  const url = `/reservations/v2${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return {
    data: data?.data || [],
    pagination: data?.pagination || null,
    error,
    isLoading,
    mutate,
    url,
  };
}

export function useReservationCalendar(params = {}) {
  const url = `/reservations/v2/calendar${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export function useReservationSlots(params = {}) {
  const url = `/reservations/v2/slots${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useOverbookingReport(params = {}) {
  const url = `/reservations/v2/overbooking-report${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export const searchReservations = (term) =>
  ApiClient.get(`/reservations/v2/search${toQuery({ q: term })}`);

export const createReservation = (payload) => ApiClient.post("/reservations/v2", payload);
export const updateReservation = (id, payload) => ApiClient.put(`/reservations/v2/${id}`, payload);
export const confirmReservation = (id, tableId) =>
  ApiClient.post(`/reservations/v2/${id}/confirm`, { table_id: tableId });
export const seatReservation = (id, tableId) =>
  ApiClient.post(`/reservations/v2/${id}/seat`, { table_id: tableId });
export const completeReservation = (id) => ApiClient.post(`/reservations/v2/${id}/complete`, {});
export const cancelReservation = (id, reason) =>
  ApiClient.post(`/reservations/v2/${id}/cancel`, { reason });
export const markNoShow = (id) => ApiClient.post(`/reservations/v2/${id}/no-show`, {});
export const assignReservationTable = (id, tableId) =>
  ApiClient.post(`/reservations/v2/${id}/table`, { table_id: tableId });
export const sendReservationReminder = (id, window) =>
  ApiClient.post(`/reservations/v2/${id}/reminder`, { window });
export const ensureSlots = (payload) => ApiClient.post("/reservations/v2/slots", payload);
export const findNextAvailable = (params) =>
  ApiClient.get(`/reservations/v2/next-available${toQuery(params)}`);

export const getPublicReservation = (token, params = {}) =>
  ApiClient.get(`/reservations/v2/public/${encodeURIComponent(token)}${toQuery(params)}`);
export const cancelPublicReservation = (token, reason, params = {}) =>
  ApiClient.post(
    `/reservations/v2/public/${encodeURIComponent(token)}/cancel${toQuery(params)}`,
    { reason }
  );
export const createPublicReservation = (payload, params = {}) =>
  ApiClient.post(`/reservations/v2/public/bookings${toQuery(params)}`, payload);

/** The slots a guest may book (public endpoint). */
export function usePublicSlots(params = {}) {
  const url = `/reservations/v2/public/slots${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

/* -------------------------------------------------------------------------- */
/* Waitlist                                                                      */
/* -------------------------------------------------------------------------- */

export function useWaitlist(params = {}) {
  const url = `/waitlist${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export const joinWaitlist = (payload) => ApiClient.post("/waitlist", payload);
export const notifyWaitlistEntry = (id, quotedWaitMinutes) =>
  ApiClient.post(`/waitlist/${id}/notify`, { quoted_wait_minutes: quotedWaitMinutes });
export const seatWaitlistEntry = (id, tableId) =>
  ApiClient.post(`/waitlist/${id}/seat`, { table_id: tableId });
export const cancelWaitlistEntry = (id, reason) =>
  ApiClient.post(`/waitlist/${id}/cancel`, { reason });
export const convertWaitlistEntry = (id, payload) =>
  ApiClient.post(`/waitlist/${id}/convert`, payload);

/* -------------------------------------------------------------------------- */
/* Loyalty                                                                       */
/* -------------------------------------------------------------------------- */

export function useLoyaltyProgram() {
  const url = "/loyalty/program";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export function useLoyaltyTiers() {
  const url = "/loyalty/tiers";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useLoyaltyMembers(params = {}) {
  const url = `/loyalty/members${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return {
    data: data?.data || [],
    pagination: data?.pagination || null,
    error,
    isLoading,
    mutate,
    url,
  };
}

export function useLoyaltyTransactions(membershipId) {
  const url = membershipId ? `/loyalty/members/${membershipId}/transactions` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export const saveLoyaltyProgram = (payload) => ApiClient.put("/loyalty/program", payload);
export const createLoyaltyTier = (payload) => ApiClient.post("/loyalty/tiers", payload);

/* --- CRM --- */

export function useCrmCustomers(params = {}) {
  const url = `/loyalty/customers${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useCrmRanking(params = {}) {
  const url = `/loyalty/customers/ranking${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useCrmBirthdays(params = {}) {
  const url = `/loyalty/customers/birthdays${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useCrmVisitHistory(phone) {
  const url = phone ? `/loyalty/customers/${encodeURIComponent(phone)}/history` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export const updateCrmCustomer = (phone, payload) =>
  ApiClient.put(`/loyalty/customers/${encodeURIComponent(phone)}`, payload);
export const updateLoyaltyTier = (id, payload) => ApiClient.put(`/loyalty/tiers/${id}`, payload);
export const deleteLoyaltyTier = (id) => ApiClient.delete(`/loyalty/tiers/${id}`);
export const joinLoyalty = (payload) => ApiClient.post("/loyalty/members", payload);
export const lookupLoyaltyMember = (params) =>
  ApiClient.get(`/loyalty/members/lookup${toQuery(params)}`);
export const updateLoyaltyMember = (id, payload) => ApiClient.put(`/loyalty/members/${id}`, payload);
export const deleteLoyaltyMember = (id) => ApiClient.delete(`/loyalty/members/${id}`);
export const adjustLoyaltyPoints = (id, payload) =>
  ApiClient.post(`/loyalty/members/${id}/adjust`, payload);
export const redeemLoyaltyPoints = (id, payload) =>
  ApiClient.post(`/loyalty/members/${id}/redeem`, payload);
export const grantBirthdayBonus = (id) =>
  ApiClient.post(`/loyalty/members/${id}/birthday-bonus`, {});

/* -------------------------------------------------------------------------- */
/* Gift cards                                                                    */
/* -------------------------------------------------------------------------- */

export function useGiftCards(params = {}) {
  const url = `/loyalty/gift-cards${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return {
    data: data?.data || [],
    pagination: data?.pagination || null,
    error,
    isLoading,
    mutate,
    url,
  };
}

export function useGiftCardTransactions(cardId) {
  const url = cardId ? `/loyalty/gift-cards/${cardId}/transactions` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export const issueGiftCard = (payload) => ApiClient.post("/loyalty/gift-cards", payload);
export const activateGiftCard = (id, pin) =>
  ApiClient.post(`/loyalty/gift-cards/${id}/activate`, { pin });
export const setGiftCardPin = (id, pin) => ApiClient.put(`/loyalty/gift-cards/${id}/pin`, { pin });
export const reloadGiftCard = (id, payload) =>
  ApiClient.post(`/loyalty/gift-cards/${id}/reload`, payload);
export const redeemGiftCard = (payload) => ApiClient.post("/loyalty/gift-cards/redeem", payload);
export const writeOffGiftCard = (id, reason) =>
  ApiClient.post(`/loyalty/gift-cards/${id}/breakage`, { reason });

/* -------------------------------------------------------------------------- */
/* Delivery                                                                      */
/* -------------------------------------------------------------------------- */

export function useDeliveryZones(params = {}) {
  const url = `/delivery/zones${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useDeliveryOrders(params = {}) {
  const url = `/delivery/orders${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return {
    data: data?.data || [],
    pagination: data?.pagination || null,
    error,
    isLoading,
    mutate,
    url,
  };
}

export function useDeliveryTracking(deliveryOrderId) {
  const url = deliveryOrderId ? `/delivery/orders/${deliveryOrderId}/tracking` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export const createDeliveryZone = (payload) => ApiClient.post("/delivery/zones", payload);
export const updateDeliveryZone = (id, payload) => ApiClient.put(`/delivery/zones/${id}`, payload);
export const deleteDeliveryZone = (id) => ApiClient.delete(`/delivery/zones/${id}`);
export const checkDeliveryAvailability = (payload) =>
  ApiClient.post("/delivery/check-availability", payload);
export const createDeliveryOrder = (payload) => ApiClient.post("/delivery/orders", payload);
export const updateDeliveryStatus = (id, payload) =>
  ApiClient.patch(`/delivery/orders/${id}/status`, payload);
export const assignDeliveryCourier = (id, courierId) =>
  ApiClient.post(`/delivery/orders/${id}/courier`, { courier_id: courierId });
export const addDeliveryTracking = (id, payload) =>
  ApiClient.post(`/delivery/orders/${id}/tracking`, payload);
export const getPublicDeliveryOrder = (token, params = {}) =>
  ApiClient.get(`/delivery/public/${encodeURIComponent(token)}${toQuery(params)}`);

/* -------------------------------------------------------------------------- */
/* Couriers                                                                      */
/* -------------------------------------------------------------------------- */

export function useCouriers(params = {}) {
  const url = `/delivery/couriers${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useCourierJobs(courierId) {
  const url = `/delivery/couriers/jobs/available${toQuery({ courierId })}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export const createCourier = (payload) => ApiClient.post("/delivery/couriers", payload);
export const updateCourier = (id, payload) => ApiClient.put(`/delivery/couriers/${id}`, payload);
export const deleteCourier = (id) => ApiClient.delete(`/delivery/couriers/${id}`);
export const setCourierAvailability = (id, isAvailable) =>
  ApiClient.patch(`/delivery/couriers/${id}/availability`, { is_available: isAvailable });

/* -------------------------------------------------------------------------- */
/* Aggregators                                                                   */
/* -------------------------------------------------------------------------- */

export function useAggregatorIntegrations() {
  const url = "/delivery/aggregators";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export const saveAggregatorIntegration = (payload) => ApiClient.post("/delivery/aggregators", payload);
export const updateAggregatorIntegration = (id, payload) =>
  ApiClient.put(`/delivery/aggregators/${id}`, payload);
export const deleteAggregatorIntegration = (id) =>
  ApiClient.delete(`/delivery/aggregators/${id}`);

/* -------------------------------------------------------------------------- */
/* Token board                                                                   */
/* -------------------------------------------------------------------------- */

export function useTokenBoard(outletId, token, options = {}) {
  const url =
    outletId && token
      ? `/token-board/${outletId}${toQuery({ token })}`
      : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher, {
    refreshInterval: options.refreshInterval ?? 5000,
    keepPreviousData: true,
  });
  return { data: data?.board || null, error, isLoading, mutate, url };
}

export const rotateDisplayToken = (outletId) =>
  ApiClient.post(`/qr-sheet/outlets/${outletId}/display-token`, {});

/* -------------------------------------------------------------------------- */
/* QR sheets                                                                     */
/* -------------------------------------------------------------------------- */

export function useQrSheet(outletId, mode = "tables") {
  const path =
    mode === "counter"
      ? `/qr-sheet/outlets/${outletId}/counter`
      : `/qr-sheet/outlets/${outletId}`;
  const url = outletId ? path : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return {
    data: data || null,
    cards: data?.cards || [],
    error,
    isLoading,
    mutate,
    url,
  };
}

/* -------------------------------------------------------------------------- */
/* Marketplace                                                                   */
/* -------------------------------------------------------------------------- */

export function useMarketplaceIntegrations(params = {}) {
  const url = `/marketplace/integrations${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useMarketplaceEvents(params = {}) {
  const url = `/marketplace/events${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useMarketplaceItemMappings(integrationId) {
  const url = integrationId
    ? `/marketplace/integrations/${integrationId}/items`
    : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useMenuCatalog() {
  const url = "/menu-items";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  const items = Array.isArray(data) ? data : data?.data || [];
  return { data: items, error, isLoading, mutate, url };
}

export const saveMarketplaceCredentials = (id, payload) =>
  ApiClient.post(`/marketplace/integrations/${id}/credentials`, payload);
export const testMarketplaceConnection = (id) =>
  ApiClient.post(`/marketplace/integrations/${id}/test`, {});
export const pushMarketplaceCatalogue = (id, menuItemIds = []) =>
  ApiClient.post(
    `/marketplace/integrations/${id}/catalogue`,
    menuItemIds.length ? { menu_item_ids: menuItemIds } : {}
  );
export const saveMarketplaceItemMappings = (id, mappings) =>
  ApiClient.put(`/marketplace/integrations/${id}/items`, { mappings });
export const pushMarketplaceAvailability = (id, payload) =>
  ApiClient.post(`/marketplace/integrations/${id}/availability`, payload);

/* -------------------------------------------------------------------------- */
/* Delivery banners                                                              */
/* -------------------------------------------------------------------------- */

export function useDeliveryBanners(params = { includeInactive: "true" }) {
  const url = `/marketplace/banners${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export const createDeliveryBanner = (payload) =>
  ApiClient.post("/marketplace/banners", payload);
export const updateDeliveryBanner = (id, payload) =>
  ApiClient.put(`/marketplace/banners/${id}`, payload);
export const deleteDeliveryBanner = (id) =>
  ApiClient.delete(`/marketplace/banners/${id}`);
export const uploadBannerImage = (formData) =>
  ApiClient.post("/marketplace/banners/upload", formData);
