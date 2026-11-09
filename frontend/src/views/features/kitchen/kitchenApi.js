import useSWR from "swr";
import ApiClient from "../../../helpers/ApiClient";

/**
 * API layer for the kitchen / printing feature.
 *
 * Every call goes through the shared ApiClient (credentials + language) and
 * every read uses SWR.
 */

const fetcher = (url) =>
  ApiClient.get(url).then((res) => {
    const body = res?.data;
    if (body && typeof body === "object" && "data" in body) return body.data;
    return body;
  });

/* ------------------------------------------------------------------ *
 * Reads
 * ------------------------------------------------------------------ */

export function useStations() {
  const APIURL = "/stations";
  const { data, error, isLoading, mutate } = useSWR(APIURL, fetcher);
  return { data, error, isLoading, mutate, APIURL };
}

export function useKdsBoard(stationId) {
  const APIURL = stationId ? `/kot?station_id=${stationId}` : "/kot";
  const { data, error, isLoading, mutate } = useSWR(APIURL, fetcher, {
    refreshInterval: 5000,
  });
  return { data, error, isLoading, mutate, APIURL };
}

export function useKotAnalytics(stationId) {
  const APIURL = stationId ? `/kot/analytics?station_id=${stationId}` : "/kot/analytics";
  const { data, error, isLoading } = useSWR(APIURL, fetcher);
  return { data, error, isLoading, APIURL };
}

export function useKotTally(stationId) {
  const APIURL = stationId ? `/kot/tally?station_id=${stationId}` : "/kot/tally";
  const { data, error, isLoading } = useSWR(APIURL, fetcher);
  return { data, error, isLoading, APIURL };
}

export function useKdsSettings(stationId) {
  const APIURL = stationId ? `/kot/settings?station_id=${stationId}` : "/kot/settings";
  const { data, error, isLoading, mutate } = useSWR(APIURL, fetcher);
  return { data, error, isLoading, mutate, APIURL };
}

export function useDishRoutes(menuItemId) {
  const APIURL = "/stations/routes";
  const { data, error, isLoading, mutate } = useSWR(APIURL, fetcher);
  return { data, error, isLoading, mutate, APIURL, menuItemId };
}

export function usePrinters() {
  const APIURL = "/printers";
  const { data, error, isLoading, mutate } = useSWR(APIURL, fetcher);
  return { data, error, isLoading, mutate, APIURL };
}

export function usePrintTransports() {
  const APIURL = "/printers/transports";
  const { data, error, isLoading } = useSWR(APIURL, fetcher);
  return { data, error, isLoading, APIURL };
}

export function usePrintTemplates(documentType) {
  const APIURL = documentType ? `/print-templates?document_type=${documentType}` : "/print-templates";
  const { data, error, isLoading, mutate } = useSWR(APIURL, fetcher);
  return { data, error, isLoading, mutate, APIURL };
}

export function usePrintJobs(filters = {}) {
  const params = new URLSearchParams();
  if (filters.status) params.set("status", filters.status);
  if (filters.job_type) params.set("job_type", filters.job_type);
  const query = params.toString();
  const APIURL = `/print-jobs${query ? `?${query}` : ""}`;
  const { data, error, isLoading, mutate } = useSWR(APIURL, fetcher);
  return { data, error, isLoading, mutate, APIURL };
}

export function usePrintAgents() {
  const APIURL = "/print-jobs/agents";
  const { data, error, isLoading, mutate } = useSWR(APIURL, fetcher);
  return { data, error, isLoading, mutate, APIURL };
}

/* ------------------------------------------------------------------ *
 * Kitchen
 * ------------------------------------------------------------------ */

export async function fireOrderToKitchen(orderId, options = {}) {
  return ApiClient.post("/kot/fire", { order_id: orderId, ...options });
}

export async function updateKotStatus(batchId, status, options = {}) {
  return ApiClient.patch(`/kot/${batchId}/status`, { status, ...options });
}

export async function recallKot(batchId, reason) {
  return ApiClient.post(`/kot/${batchId}/recall`, { reason });
}

export async function completeAllOpen(stationId) {
  return ApiClient.post(`/kot/stations/${stationId}/complete-all`);
}

export async function markAllServed(stationId) {
  return ApiClient.post(`/kot/stations/${stationId}/serve-all`);
}

export async function saveKdsSettings(payload) {
  return ApiClient.put("/kot/settings", payload);
}

/* ------------------------------------------------------------------ *
 * Stations
 * ------------------------------------------------------------------ */

export async function createStation(payload) {
  return ApiClient.post("/stations", payload);
}

export async function updateStation(stationId, payload) {
  return ApiClient.put(`/stations/${stationId}`, payload);
}

export async function deleteStation(stationId) {
  return ApiClient.delete(`/stations/${stationId}`);
}

export async function setDefaultStation(stationId) {
  return ApiClient.post(`/stations/${stationId}/default`);
}

export async function saveDishRoutes(menuItemId, routes) {
  return ApiClient.put(`/stations/routes/${menuItemId}`, { routes });
}

export async function deleteDishRoute(routeId) {
  return ApiClient.delete(`/stations/routes/${routeId}`);
}

/* ------------------------------------------------------------------ *
 * Printers
 * ------------------------------------------------------------------ */

export async function createPrinter(payload) {
  return ApiClient.post("/printers", payload);
}

export async function updatePrinter(printerId, payload) {
  return ApiClient.put(`/printers/${printerId}`, payload);
}

export async function deletePrinter(printerId) {
  return ApiClient.delete(`/printers/${printerId}`);
}

export async function setDefaultPrinter(printerId) {
  return ApiClient.post(`/printers/${printerId}/default`);
}

export async function checkPrinterStatus(printerId) {
  return ApiClient.get(`/printers/${printerId}/status`);
}

export async function testPrinter(printerId) {
  return ApiClient.post(`/printers/${printerId}/test`);
}

/* ------------------------------------------------------------------ *
 * Print jobs
 * ------------------------------------------------------------------ */

export async function printJob(jobId) {
  return ApiClient.post(`/print-jobs/${jobId}/print`);
}

export async function retryPrintJob(jobId, reason = "Operator retry from print jobs page") {
  return ApiClient.post(`/print-jobs/${jobId}/retry`, { reason });
}

export async function cancelPrintJob(jobId) {
  return ApiClient.delete(`/print-jobs/${jobId}`);
}

export async function createPrintAgent(name) {
  return ApiClient.post("/print-jobs/agents", { name });
}

export async function disablePrintAgent(agentId) {
  return ApiClient.delete(`/print-jobs/agents/${agentId}`);
}

/**
 * Pick the jobs that are waiting for the browser print queue.
 */
export async function pickBrowserPrintJobs() {
  const res = await ApiClient.get("/print-jobs/browser/next");
  return res?.data?.data || [];
}

/**
 * Report the outcome of a browser print.
 */
export async function completeBrowserPrintJob(jobId, success = true, error = null) {
  return ApiClient.post(`/print-jobs/browser/${jobId}/complete`, { success, error });
}

/* ------------------------------------------------------------------ *
 * Templates
 * ------------------------------------------------------------------ */

export async function createPrintTemplate(payload) {
  return ApiClient.post("/print-templates", payload);
}

export async function updatePrintTemplate(templateId, payload) {
  return ApiClient.put(`/print-templates/${templateId}`, payload);
}

export async function deletePrintTemplate(templateId) {
  return ApiClient.delete(`/print-templates/${templateId}`);
}

export async function setDefaultPrintTemplate(templateId) {
  return ApiClient.post(`/print-templates/${templateId}/default`);
}

export async function renderPrintTemplate(templateId, payload) {
  return ApiClient.post(`/print-templates/${templateId}/render`, { payload });
}

/* ------------------------------------------------------------------ *
 * Prep stages
 * ------------------------------------------------------------------ */

export function usePrepStageTemplates() {
  const APIURL = "/prep-stages/templates";
  const { data, error, isLoading, mutate } = useSWR(APIURL, fetcher);
  return {
    data: Array.isArray(data) ? data : [],
    error,
    isLoading,
    mutate,
    APIURL,
  };
}

export function usePrepStages(templateId) {
  const APIURL = templateId ? `/prep-stages?template_id=${encodeURIComponent(templateId)}` : "/prep-stages";
  const { data, error, isLoading, mutate } = useSWR(APIURL, fetcher);
  return {
    data: Array.isArray(data) ? data : [],
    error,
    isLoading,
    mutate,
    APIURL,
  };
}

export function usePrepStageRoutes() {
  const APIURL = "/prep-stages/routes";
  const { data, error, isLoading, mutate } = useSWR(APIURL, fetcher);
  return {
    data: Array.isArray(data) ? data : [],
    error,
    isLoading,
    mutate,
    APIURL,
  };
}

export function useDishCatalogue() {
  const APIURL = "/menu-items";
  const { data, error, isLoading } = useSWR(APIURL, fetcher);
  return {
    data: Array.isArray(data) ? data : [],
    error,
    isLoading,
    APIURL,
  };
}

export function useBatchPrepStages(batchId) {
  const APIURL = batchId ? `/prep-stages/batches/${encodeURIComponent(batchId)}` : null;
  const { data, error, isLoading, mutate } = useSWR(APIURL, fetcher);
  return {
    data: Array.isArray(data) ? data : [],
    error,
    isLoading,
    mutate,
    APIURL,
  };
}

export async function createPrepStage(payload) {
  return ApiClient.post("/prep-stages", payload);
}

export async function updatePrepStage(stageId, payload) {
  return ApiClient.put(`/prep-stages/${stageId}`, payload);
}

export async function deletePrepStage(stageId) {
  return ApiClient.delete(`/prep-stages/${stageId}`);
}

export async function createPrepStageTemplate(payload) {
  return ApiClient.post("/prep-stages/templates", payload);
}

export async function updatePrepStageTemplate(templateId, payload) {
  return ApiClient.put(`/prep-stages/templates/${templateId}`, payload);
}

export async function setPrepStageRoute(payload) {
  return ApiClient.put("/prep-stages/routes", payload);
}

export async function advancePrepStageItem(batchId, itemId) {
  return ApiClient.post(`/prep-stages/batches/${batchId}/items/${itemId}/advance`);
}

export async function skipPrepStageItem(batchId, itemId) {
  return ApiClient.post(`/prep-stages/batches/${batchId}/items/${itemId}/skip`);
}

/* ------------------------------------------------------------------ *
 * Kitchen -> waiter messages
 * ------------------------------------------------------------------ */

export function useKitchenMessages(filters = {}) {
  const params = new URLSearchParams();
  if (filters.status) params.set("status", filters.status);
  if (filters.order_id) params.set("order_id", filters.order_id);
  const query = params.toString();
  const APIURL = `/kitchen-messages${query ? `?${query}` : ""}`;
  const { data, error, isLoading, mutate } = useSWR(APIURL, fetcher);
  return {
    data: Array.isArray(data) ? data : [],
    error,
    isLoading,
    mutate,
    APIURL,
  };
}

export function useKitchenMessageBadge() {
  const APIURL = "/kitchen-messages/badge";
  const { data, error, isLoading, mutate } = useSWR(APIURL, fetcher);
  return { data, error, isLoading, mutate, APIURL };
}

export async function sendKitchenMessage(payload) {
  return ApiClient.post("/kitchen-messages", payload);
}

export async function resolveKitchenMessage(messageId) {
  return ApiClient.post(`/kitchen-messages/${messageId}/resolve`);
}

/* ------------------------------------------------------------------ *
 * Label templates
 * ------------------------------------------------------------------ */

export function useLabelTemplates(activeOnly = false) {
  const APIURL = activeOnly ? "/labels?active=true" : "/labels";
  const { data, error, isLoading, mutate } = useSWR(APIURL, fetcher);
  return {
    data: Array.isArray(data) ? data : [],
    error,
    isLoading,
    mutate,
    APIURL,
  };
}

export function useLabelInventoryItems(search = "") {
  const params = new URLSearchParams({ perPage: "200" });
  if (search) params.set("search", search);
  const APIURL = `/inventory/procurement/items?${params.toString()}`;
  const { data, error, isLoading, mutate } = useSWR(APIURL, fetcher);
  return {
    data: Array.isArray(data) ? data : [],
    error,
    isLoading,
    mutate,
    APIURL,
  };
}

export async function createLabelTemplate(payload) {
  return ApiClient.post("/labels", payload);
}

export async function updateLabelTemplate(templateId, payload) {
  return ApiClient.put(`/labels/${templateId}`, payload);
}

export async function deleteLabelTemplate(templateId) {
  return ApiClient.delete(`/labels/${templateId}`);
}

export async function renderLabelTemplate(templateId, payload) {
  return ApiClient.post(`/labels/${templateId}/render`, payload);
}

export async function printLabelTemplate(templateId, payload) {
  return ApiClient.post(`/labels/${templateId}/print`, payload);
}
