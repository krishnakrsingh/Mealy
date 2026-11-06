/**
 * API layer of the AI feature area.
 *
 * Reads go through SWR, writes go through the shared ApiClient.
 */

import useSWR from "swr";
import ApiClient from "../../../helpers/ApiClient";

const fetcher = (url) => ApiClient.get(url).then((res) => res.data);

/** Build a query string, skipping empty values. */
export function toQuery(params = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    search.append(key, String(value));
  }
  const query = search.toString();
  return query ? `?${query}` : "";
}

/** The error message of an API error. */
export function errorMessage(error, fallback = "Something went wrong. Please try again.") {
  return error?.response?.data?.message || error?.message || fallback;
}

/* -------------------------------------------------------------------------- */
/* Status, health and the tool catalogue                                       */
/* -------------------------------------------------------------------------- */

export function useAiStatus() {
  const url = "/ai/status";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export function useAiHealth() {
  const url = "/ai/health";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export function useAiTools() {
  const url = "/ai/tools";
  const { data, error, isLoading } = useSWR(url, fetcher);
  return { tools: data?.data || [], error, isLoading, url };
}

/* -------------------------------------------------------------------------- */
/* The assistant                                                               */
/* -------------------------------------------------------------------------- */

export function useAiConversations() {
  const url = "/ai/assistant/conversations";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { conversations: data?.data || [], error, isLoading, mutate, url };
}

export function useAiMessages(conversationId) {
  const url = conversationId ? `/ai/assistant/conversations/${conversationId}` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { messages: data?.data || [], error, isLoading, mutate, url };
}

export const askAi = (payload) => ApiClient.post("/ai/assistant/chat", payload);

export const deleteAiConversation = (id) => ApiClient.delete(`/ai/assistant/conversations/${id}`);

/* -------------------------------------------------------------------------- */
/* The natural language report                                                 */
/* -------------------------------------------------------------------------- */

export const runAiReport = (payload) => ApiClient.post("/ai/report", payload);

/* -------------------------------------------------------------------------- */
/* The imports                                                                 */
/* -------------------------------------------------------------------------- */

export const importMenuPhoto = (payload) => ApiClient.post("/ai/import/menu-photo", payload);

export const importRecipePhoto = (payload) => ApiClient.post("/ai/import/recipe-photo", payload);

export const suggestAiColumns = (payload) => ApiClient.post("/ai/import/columns", payload);

export const runAiImportPipeline = (payload) => ApiClient.post("/ai/import/pipeline", payload);

export const commitAiImport = (payload) => ApiClient.post("/ai/import/commit", payload);

export function useAiStagedImports() {
  const url = "/ai/import/staged";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { imports: data?.data || [], error, isLoading, mutate, url };
}

/* -------------------------------------------------------------------------- */
/* The warnings and the anomalies                                              */
/* -------------------------------------------------------------------------- */

export function useAiWarnings(params = {}) {
  const url = `/ai/warnings${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { warnings: data?.data || [], error, isLoading, mutate, url };
}

export const acknowledgeAiWarning = (id) => ApiClient.post(`/ai/warnings/${id}/acknowledge`);

export const evaluateAiWarnings = (payload) => ApiClient.post("/ai/warnings/evaluate", payload);

export function useAiAnomalies(params = {}) {
  const url = `/ai/anomalies${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { anomalies: data?.data || [], error, isLoading, mutate, url };
}

export const scanAiAnomalies = (payload = {}) => ApiClient.post("/ai/anomalies/scan", payload);

export const acknowledgeAiAnomaly = (id) => ApiClient.post(`/ai/anomalies/${id}/acknowledge`);

/* -------------------------------------------------------------------------- */
/* The write proposals                                                         */
/* -------------------------------------------------------------------------- */

export function useAiProposals(params = {}) {
  const url = `/ai/proposals${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { proposals: data?.data || [], error, isLoading, mutate, url };
}

export function useAiOperations() {
  const url = "/ai/proposals/operations";
  const { data, error, isLoading } = useSWR(url, fetcher);
  return { operations: data?.data || [], error, isLoading, url };
}

export const createAiProposal = (payload) => ApiClient.post("/ai/proposals", payload);

export const approveAiProposal = (id) => ApiClient.post(`/ai/proposals/${id}/approve`);

export const rejectAiProposal = (id) => ApiClient.post(`/ai/proposals/${id}/reject`);

/* -------------------------------------------------------------------------- */
/* The usage and the settings                                                  */
/* -------------------------------------------------------------------------- */

export function useAiUsage() {
  const url = "/ai/usage";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { usage: data?.data || null, error, isLoading, mutate, url };
}

export function useAiSettings() {
  const url = "/ai/settings";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { settings: data?.data || null, error, isLoading, mutate, url };
}

export const updateAiSettings = (payload) => ApiClient.put("/ai/settings", payload);
