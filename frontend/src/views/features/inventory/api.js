/**
 * API layer of the inventory & procurement feature area.
 *
 * Reads go through SWR, writes go through the shared ApiClient so the auth
 * cookie, the language header and the error shape stay consistent with the
 * rest of the app.
 */

import useSWR from "swr";
import ApiClient from "../../../helpers/ApiClient";

/** SWR fetcher: returns the parsed body. */
export const fetcher = (url) => ApiClient.get(url).then((res) => res.data);

/** Build a query string, skipping empty values. */
export function toQuery(params = {}) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === "") return;
    search.append(key, String(value));
  });
  const query = search.toString();
  return query ? `?${query}` : "";
}

/** Extract the message of an API error. */
export const errorMessage = (error, fallback) =>
  error?.response?.data?.message || error?.message || fallback;

/** Normalise `{ data: [] }`, `{ data: { rows: [] } }` and plain arrays. */
export function rowsOf(payload) {
  const value = payload?.data ?? payload;
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.rows)) return value.rows;
  if (Array.isArray(value?.data)) return value.data;
  return [];
}

/** Normalise an object response. */
export function objectOf(payload) {
  const value = payload?.data ?? payload;
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  return null;
}

/* -------------------------------------------------------------------------- */
/* Suppliers                                                                     */
/* -------------------------------------------------------------------------- */

export function useSuppliers(params = {}) {
  const url = `/suppliers${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], pagination: data?.pagination || null, error, isLoading, mutate, url };
}

export function useSupplier(id) {
  const url = id ? `/suppliers/${id}` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export function useSupplierPerformance(id) {
  const url = id ? `/suppliers/${id}/performance` : null;
  const { data, error, isLoading } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, url };
}

export function useSupplierBalance(id) {
  const url = id ? `/suppliers/${id}/balance` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export const suppliersApi = {
  list: (params = {}) => ApiClient.get("/suppliers", { params }),
  all: () => ApiClient.get("/suppliers/all"),
  search: (q) => ApiClient.get("/suppliers/search", { params: { q } }),
  get: (id) => ApiClient.get(`/suppliers/${id}`),
  create: (data) => ApiClient.post("/suppliers", data),
  update: (id, data) => ApiClient.put(`/suppliers/${id}`, data),
  remove: (id) => ApiClient.delete(`/suppliers/${id}`),
  restore: (id) => ApiClient.post(`/suppliers/${id}/restore`),
  listItems: (id) => ApiClient.get(`/suppliers/${id}/items`),
  addItem: (id, data) => ApiClient.post(`/suppliers/${id}/items`, data),
  updateItem: (id, itemId, data) => ApiClient.put(`/suppliers/${id}/items/${itemId}`, data),
  removeItem: (id, itemId) => ApiClient.delete(`/suppliers/${id}/items/${itemId}`),
  performance: (id) => ApiClient.get(`/suppliers/${id}/performance`),
  balance: (id) => ApiClient.get(`/suppliers/${id}/balance`),
  reconcile: (id) => ApiClient.post(`/suppliers/${id}/balance/reconcile`),
};

/* -------------------------------------------------------------------------- */
/* Purchase orders                                                               */
/* -------------------------------------------------------------------------- */

export function usePurchaseOrders(params = {}) {
  const url = `/purchase-orders${toQuery(params)}`;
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

export function usePurchaseOrder(id) {
  const url = id ? `/purchase-orders/${id}` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export const purchaseApi = {
  list: (params = {}) => ApiClient.get("/purchase-orders", { params }),
  get: (id) => ApiClient.get(`/purchase-orders/${id}`),
  items: (id) => ApiClient.get(`/purchase-orders/${id}/items`),
  create: (data) => ApiClient.post("/purchase-orders", data),
  update: (id, data) => ApiClient.put(`/purchase-orders/${id}`, data),
  remove: (id) => ApiClient.delete(`/purchase-orders/${id}`),
  submit: (id) => ApiClient.post(`/purchase-orders/${id}/submit`),
  approve: (id) => ApiClient.post(`/purchase-orders/${id}/approve`),
  reject: (id, reason) => ApiClient.post(`/purchase-orders/${id}/reject`, { reason }),
  markOrdered: (id) => ApiClient.post(`/purchase-orders/${id}/order`),
  cancel: (id, reason) => ApiClient.post(`/purchase-orders/${id}/cancel`, { reason }),
  receive: (id, data) => ApiClient.post(`/purchase-orders/${id}/receive`, data),
  convertToInvoice: (id, data) => ApiClient.post(`/purchase-orders/${id}/convert-to-invoice`, data),
  drafts: () => ApiClient.get("/purchase-orders/drafts"),
  addDraftItem: (data) => ApiClient.post("/purchase-orders/drafts/items", data),
  addBulkDraftItems: (items) => ApiClient.post("/purchase-orders/drafts/items/bulk", { items }),
  updateDraftItem: (itemId, quantity) =>
    ApiClient.put(`/purchase-orders/drafts/items/${itemId}`, { quantity }),
  removeDraftItem: (itemId) => ApiClient.delete(`/purchase-orders/drafts/items/${itemId}`),
  invoices: (params = {}) => ApiClient.get("/purchase-orders/invoices/list", { params }),
  payInvoice: (id, amount) => ApiClient.post(`/purchase-orders/invoices/${id}/pay`, { amount }),
};

/* -------------------------------------------------------------------------- */
/* Stock transfers                                                               */
/* -------------------------------------------------------------------------- */

export function useStockTransfers(params = {}) {
  const url = `/stock-transfers${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useStockTransfer(id) {
  const url = id ? `/stock-transfers/${id}` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export const transfersApi = {
  list: (params = {}) => ApiClient.get("/stock-transfers", { params }),
  get: (id) => ApiClient.get(`/stock-transfers/${id}`),
  create: (data) => ApiClient.post("/stock-transfers", data),
  update: (id, data) => ApiClient.put(`/stock-transfers/${id}`, data),
  remove: (id) => ApiClient.delete(`/stock-transfers/${id}`),
  dispatch: (id) => ApiClient.post(`/stock-transfers/${id}/dispatch`),
  complete: (id) => ApiClient.post(`/stock-transfers/${id}/complete`),
  cancel: (id) => ApiClient.post(`/stock-transfers/${id}/cancel`),
};

/* -------------------------------------------------------------------------- */
/* Locations                                                                    */
/* -------------------------------------------------------------------------- */

export function useLocations(params = {}) {
  const url = `/locations${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useLocationStock(locationId, params = {}) {
  const url = locationId ? `/locations/${locationId}/stock${toQuery(params)}` : null;
  const { data, error, isLoading } = useSWR(url, fetcher);
  return { data: rowsOf(data), error, isLoading, url };
}

export function useOutlets(params = {}) {
  const url = `/outlets${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: rowsOf(data), error, isLoading, mutate, url };
}

export const locationsApi = {
  list: (params = {}) => ApiClient.get("/locations", { params }),
  allStock: () => ApiClient.get("/locations/stock"),
  get: (id) => ApiClient.get(`/locations/${id}`),
  stock: (id, params = {}) => ApiClient.get(`/locations/${id}/stock`, { params }),
  create: (data) => ApiClient.post("/locations", data),
  update: (id, data) => ApiClient.put(`/locations/${id}`, data),
  remove: (id) => ApiClient.delete(`/locations/${id}`),
};

/* -------------------------------------------------------------------------- */
/* Procurement                                                                   */
/* -------------------------------------------------------------------------- */

export function useWastageReasons(params = {}) {
  const url = `/inventory/procurement/wastage/reasons${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useWastageEntries(params = {}) {
  const url = `/inventory/procurement/wastage${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useWastageAnalysis(params = {}) {
  const url = `/inventory/procurement/wastage/analysis${toQuery(params)}`;
  const { data, error, isLoading } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, url };
}

export const wastageApi = {
  reasons: (params = {}) => ApiClient.get("/inventory/procurement/wastage/reasons", { params }),
  createReason: (data) => ApiClient.post("/inventory/procurement/wastage/reasons", data),
  updateReason: (id, data) => ApiClient.put(`/inventory/procurement/wastage/reasons/${id}`, data),
  removeReason: (id) => ApiClient.delete(`/inventory/procurement/wastage/reasons/${id}`),
  list: (params = {}) => ApiClient.get("/inventory/procurement/wastage", { params }),
  record: (data) => ApiClient.post("/inventory/procurement/wastage", data),
  approve: (id) => ApiClient.post(`/inventory/procurement/wastage/${id}/approve`),
  reject: (id) => ApiClient.post(`/inventory/procurement/wastage/${id}/reject`),
  analysis: (params = {}) => ApiClient.get("/inventory/procurement/wastage/analysis", { params }),
};

export function useUnitConversions() {
  const url = "/inventory/procurement/units";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export const unitsApi = {
  list: () => ApiClient.get("/inventory/procurement/units"),
  create: (data) => ApiClient.post("/inventory/procurement/units", data),
  update: (id, data) => ApiClient.put(`/inventory/procurement/units/${id}`, data),
  remove: (id) => ApiClient.delete(`/inventory/procurement/units/${id}`),
  convert: (data) => ApiClient.post("/inventory/procurement/units/convert", data),
  parse: (text) => ApiClient.post("/inventory/procurement/units/parse", { text }),
};

export function useBatches(params = {}) {
  const url = `/inventory/procurement/batches${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useExpiryReport(days = 30) {
  const url = `/inventory/procurement/batches/expiry-report${toQuery({ days })}`;
  const { data, error, isLoading } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, url };
}

export const batchesApi = {
  list: (params = {}) => ApiClient.get("/inventory/procurement/batches", { params }),
  expiryReport: (days) => ApiClient.get("/inventory/procurement/batches/expiry-report", { params: { days } }),
  get: (id) => ApiClient.get(`/inventory/procurement/batches/${id}`),
  create: (data) => ApiClient.post("/inventory/procurement/batches", data),
  update: (id, data) => ApiClient.put(`/inventory/procurement/batches/${id}`, data),
  setStatus: (id, status) => ApiClient.post(`/inventory/procurement/batches/${id}/status`, { status }),
  consume: (data) => ApiClient.post("/inventory/procurement/batches/consume", data),
};

export function useStockCounts(params = {}) {
  const url = `/inventory/procurement/stock-counts${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useStockCount(id) {
  const url = id ? `/inventory/procurement/stock-counts/${id}` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export const stockCountsApi = {
  list: (params = {}) => ApiClient.get("/inventory/procurement/stock-counts", { params }),
  get: (id) => ApiClient.get(`/inventory/procurement/stock-counts/${id}`),
  create: (data) => ApiClient.post("/inventory/procurement/stock-counts", data),
  record: (id, items) => ApiClient.put(`/inventory/procurement/stock-counts/${id}/counts`, { items }),
  submit: (id) => ApiClient.post(`/inventory/procurement/stock-counts/${id}/submit`),
  approve: (id) => ApiClient.post(`/inventory/procurement/stock-counts/${id}/approve`),
  post: (id) => ApiClient.post(`/inventory/procurement/stock-counts/${id}/post`),
};

export function useValuation(params = {}) {
  const url = `/inventory/procurement/valuation${toQuery(params)}`;
  const { data, error, isLoading } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, url };
}

export const valuationApi = {
  get: (params = {}) => ApiClient.get("/inventory/procurement/valuation", { params }),
};

export function useMenuProfitability(params = {}) {
  const url = `/inventory/procurement/recipe-cost/menu${toQuery(params)}`;
  const { data, error, isLoading } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, url };
}

export function useMenuItemCost(menuItemId, params = {}) {
  const url = menuItemId ? `/inventory/procurement/recipe-cost/${menuItemId}${toQuery(params)}` : null;
  const { data, error, isLoading } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, url };
}

export const recipeCostApi = {
  menuProfitability: (params = {}) => ApiClient.get("/inventory/procurement/recipe-cost/menu", { params }),
  menuItem: (id, params = {}) => ApiClient.get(`/inventory/procurement/recipe-cost/${id}`, { params }),
};

export function useReorderSuggestions(params = {}) {
  const url = `/inventory/procurement/reorder/suggestions${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export function useLowStockAlerts(params = {}) {
  const url = `/inventory/procurement/reorder/low-stock${toQuery(params)}`;
  const { data, error, isLoading } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, url };
}

export const reorderApi = {
  suggestions: (params = {}) => ApiClient.get("/inventory/procurement/reorder/suggestions", { params }),
  lowStock: (params = {}) => ApiClient.get("/inventory/procurement/reorder/low-stock", { params }),
  createDraftPO: (data) => ApiClient.post("/inventory/procurement/reorder/draft-po", data),
};

export function useInventoryItemsProcurement(params = {}) {
  const url = `/inventory/procurement/items${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return {
    data: data?.data || [],
    pagination: data?.pagination || null,
    statusCounts: data?.statusCounts || null,
    error,
    isLoading,
    mutate,
    url,
  };
}

export const procurementItemsApi = {
  list: (params = {}) => ApiClient.get("/inventory/procurement/items", { params }),
  update: (id, data) => ApiClient.put(`/inventory/procurement/items/${id}`, data),
  bulkPriceUpdate: (items) =>
    ApiClient.post("/inventory/procurement/items/bulk-price-update", { items }),
  previewBulkStockAdjustment: (items) =>
    ApiClient.post("/inventory/procurement/items/bulk-stock-adjustment/preview", { items }),
  applyBulkStockAdjustment: (items) =>
    ApiClient.post("/inventory/procurement/items/bulk-stock-adjustment", { items }),
};

/* -------------------------------------------------------------------------- */
/* Serial numbers (B10)                                                          */
/* -------------------------------------------------------------------------- */

export function useSerials(params = {}) {
  const url = `/serials${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return {
    data: rowsOf(data),
    pagination: data?.pagination || null,
    error,
    isLoading,
    mutate,
    url,
  };
}

export function useSerialHistory(id) {
  const url = id ? `/serials/${id}/history` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: objectOf(data), error, isLoading, mutate, url };
}

export const serialsApi = {
  list: (params = {}) => ApiClient.get("/serials", { params }),
  history: (id) => ApiClient.get(`/serials/${id}/history`),
  record: (data) => ApiClient.post("/serials/record", data),
  reserve: (data) => ApiClient.post("/serials/reserve", data),
  consume: (data) => ApiClient.post("/serials/consume", data),
  release: (data) => ApiClient.post("/serials/release", data),
  markStatus: (data) => ApiClient.post("/serials/status", data),
};

/* -------------------------------------------------------------------------- */
/* Production batches (B10)                                                      */
/* -------------------------------------------------------------------------- */

export function useProductionBatches(params = {}) {
  const url = `/production${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return {
    data: rowsOf(data),
    pagination: data?.pagination || null,
    error,
    isLoading,
    mutate,
    url,
  };
}

export function useProductionBatch(id) {
  const url = id ? `/production/${id}` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: objectOf(data), error, isLoading, mutate, url };
}

export function useYieldVariance(params = {}) {
  const url = `/production/yield-variance${toQuery(params)}`;
  const { data, error, isLoading } = useSWR(url, fetcher);
  return { data: objectOf(data), error, isLoading, url };
}

export const productionApi = {
  list: (params = {}) => ApiClient.get("/production", { params }),
  get: (id) => ApiClient.get(`/production/${id}`),
  create: (data) => ApiClient.post("/production", data),
  complete: (id, data) => ApiClient.post(`/production/${id}/complete`, data),
  yieldVariance: (params = {}) => ApiClient.get("/production/yield-variance", { params }),
};

/* -------------------------------------------------------------------------- */
/* Buffet menus & sessions (B10)                                                 */
/* -------------------------------------------------------------------------- */

export function useBuffetMenus(params = {}) {
  const url = `/buffet/menus${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: rowsOf(data), error, isLoading, mutate, url };
}

export function useBuffetMenu(id) {
  const url = id ? `/buffet/menus/${id}` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: objectOf(data), error, isLoading, mutate, url };
}

export function useBuffetSessions(params = {}) {
  const url = `/buffet/sessions${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: rowsOf(data), error, isLoading, mutate, url };
}

export function useBuffetSession(id) {
  const url = id ? `/buffet/sessions/${id}` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: objectOf(data), error, isLoading, mutate, url };
}

export function useBuffetReport(params = {}) {
  const url = `/buffet/sessions/report${toQuery(params)}`;
  const { data, error, isLoading } = useSWR(url, fetcher);
  return { data: objectOf(data), error, isLoading, url };
}

export const buffetApi = {
  menus: (params = {}) => ApiClient.get("/buffet/menus", { params }),
  menu: (id) => ApiClient.get(`/buffet/menus/${id}`),
  createMenu: (data) => ApiClient.post("/buffet/menus", data),
  updateMenu: (id, data) => ApiClient.put(`/buffet/menus/${id}`, data),
  sessions: (params = {}) => ApiClient.get("/buffet/sessions", { params }),
  session: (id) => ApiClient.get(`/buffet/sessions/${id}`),
  openSession: (data) => ApiClient.post("/buffet/sessions", data),
  recordCovers: (id, covers) => ApiClient.post(`/buffet/sessions/${id}/covers`, { actual_covers: covers }),
  closeSession: (id, data) => ApiClient.post(`/buffet/sessions/${id}/close`, data),
  report: (params = {}) => ApiClient.get("/buffet/sessions/report", { params }),
};

/* -------------------------------------------------------------------------- */
/* Bar: counts, kegs, liquor register (B10)                                      */
/* -------------------------------------------------------------------------- */

export function useBarCounts(params = {}) {
  const url = `/bar/counts${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: rowsOf(data), error, isLoading, mutate, url };
}

export function useBarCount(id) {
  const url = id ? `/bar/counts/${id}` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: objectOf(data), error, isLoading, mutate, url };
}

export function useKegBoard(params = {}) {
  const url = `/bar/kegs/board${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: rowsOf(data), error, isLoading, mutate, url };
}

export function useKegChanges(params = {}) {
  const url = `/bar/kegs/changes${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: rowsOf(data), error, isLoading, mutate, url };
}

export function useLiquorRegister(params = {}) {
  const url = `/bar/liquor-register${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return {
    data: rowsOf(data),
    summary: data?.summary || null,
    error,
    isLoading,
    mutate,
    url,
  };
}

export const barApi = {
  counts: (params = {}) => ApiClient.get("/bar/counts", { params }),
  count: (id) => ApiClient.get(`/bar/counts/${id}`),
  createCount: (data) => ApiClient.post("/bar/counts", data),
  submitCount: (id, data) => ApiClient.post(`/bar/counts/${id}/submit`, data),
  approveCount: (id, data) => ApiClient.post(`/bar/counts/${id}/approve`, data),
  nightAudit: (data) => ApiClient.post("/bar/night-audit", data),
  kegBoard: (params = {}) => ApiClient.get("/bar/kegs/board", { params }),
  kegChanges: (params = {}) => ApiClient.get("/bar/kegs/changes", { params }),
  recordKegChange: (data) => ApiClient.post("/bar/kegs/changes", data),
  liquorRegister: (params = {}) => ApiClient.get("/bar/liquor-register", { params }),
  recordLiquorMovement: (data) => ApiClient.post("/bar/liquor-register", data),
  liquorRegisterCsvUrl: (params = {}) => `/bar/liquor-register${toQuery({ ...params, format: "csv" })}`,
};

/* -------------------------------------------------------------------------- */
/* Requisitions (B10)                                                            */
/* -------------------------------------------------------------------------- */

export function useStockRequisitions(params = {}) {
  const url = `/requisitions/stock${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: rowsOf(data), error, isLoading, mutate, url };
}

export function useStockRequisition(id) {
  const url = id ? `/requisitions/stock/${id}` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: objectOf(data), error, isLoading, mutate, url };
}

export function usePurchaseRequisitions(params = {}) {
  const url = `/requisitions/purchase${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: rowsOf(data), error, isLoading, mutate, url };
}

export function usePurchaseRequisition(id) {
  const url = id ? `/requisitions/purchase/${id}` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: objectOf(data), error, isLoading, mutate, url };
}

export const requisitionsApi = {
  stock: {
    list: (params = {}) => ApiClient.get("/requisitions/stock", { params }),
    get: (id) => ApiClient.get(`/requisitions/stock/${id}`),
    create: (data) => ApiClient.post("/requisitions/stock", data),
    transition: (id, data) => ApiClient.post(`/requisitions/stock/${id}/transition`, data),
    fulfil: (id, data) => ApiClient.post(`/requisitions/stock/${id}/fulfil`, data),
  },
  purchase: {
    list: (params = {}) => ApiClient.get("/requisitions/purchase", { params }),
    get: (id) => ApiClient.get(`/requisitions/purchase/${id}`),
    create: (data) => ApiClient.post("/requisitions/purchase", data),
    transition: (id, data) => ApiClient.post(`/requisitions/purchase/${id}/transition`, data),
  },
};

/* -------------------------------------------------------------------------- */
/* Supplier quotations (B10)                                                     */
/* -------------------------------------------------------------------------- */

export function useQuotations(params = {}) {
  const url = `/quotations${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: rowsOf(data), error, isLoading, mutate, url };
}

export function useQuotation(id) {
  const url = id ? `/quotations/${id}` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: objectOf(data), error, isLoading, mutate, url };
}

export function useQuotationCompare(params = {}) {
  const url = `/quotations/compare${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: objectOf(data), error, isLoading, mutate, url };
}

export const quotationsApi = {
  list: (params = {}) => ApiClient.get("/quotations", { params }),
  get: (id) => ApiClient.get(`/quotations/${id}`),
  create: (data) => ApiClient.post("/quotations", data),
  transition: (id, data) => ApiClient.post(`/quotations/${id}/transition`, data),
  compare: (data) => ApiClient.post("/quotations/compare", data),
};

/* -------------------------------------------------------------------------- */
/* Central kitchen / franchise distribution (B10)                                */
/* -------------------------------------------------------------------------- */

export function useCentralBatches(params = {}) {
  const url = `/central-kitchen/batches${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: rowsOf(data), error, isLoading, mutate, url };
}

export function useCentralBatch(id) {
  const url = id ? `/central-kitchen/batches/${id}` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: objectOf(data), error, isLoading, mutate, url };
}

export function useCentralDispatches(params = {}) {
  const url = `/central-kitchen/dispatches${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: rowsOf(data), error, isLoading, mutate, url };
}

export function useCentralDispatch(id) {
  const url = id ? `/central-kitchen/dispatches/${id}` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: objectOf(data), error, isLoading, mutate, url };
}

export const centralKitchenApi = {
  batches: (params = {}) => ApiClient.get("/central-kitchen/batches", { params }),
  batch: (id) => ApiClient.get(`/central-kitchen/batches/${id}`),
  createBatch: (data) => ApiClient.post("/central-kitchen/batches", data),
  transitionBatch: (id, data) => ApiClient.post(`/central-kitchen/batches/${id}/transition`, data),
  dispatchBatch: (id, data) => ApiClient.post(`/central-kitchen/batches/${id}/dispatch`, data),
  dispatches: (params = {}) => ApiClient.get("/central-kitchen/dispatches", { params }),
  dispatch: (id) => ApiClient.get(`/central-kitchen/dispatches/${id}`),
  receiveDispatch: (id, data) => ApiClient.post(`/central-kitchen/dispatches/${id}/receive`, data),
};

export default {
  suppliersApi,
  purchaseApi,
  transfersApi,
  locationsApi,
  wastageApi,
  unitsApi,
  batchesApi,
  stockCountsApi,
  valuationApi,
  recipeCostApi,
  reorderApi,
  procurementItemsApi,
  serialsApi,
  productionApi,
  buffetApi,
  barApi,
  requisitionsApi,
  quotationsApi,
  centralKitchenApi,
};
