/**
 * API layer of the analytics feature area (notifications, templates,
 * campaigns, report subscriptions, operations and integrations).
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

/* -------------------------------------------------------------------------- */
/* Notifications                                                                */
/* -------------------------------------------------------------------------- */

export function useNotifications(params = {}) {
  const url = `/notifications${toQuery(params)}`;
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

export function useUnreadCount() {
  const { data, error, isLoading, mutate } = useSWR("/notifications/unread-count", fetcher);
  return { unread: data?.data?.unread || 0, error, isLoading, mutate };
}

export function useNotificationChannels() {
  const { data, error, isLoading } = useSWR("/notifications/channels", fetcher);
  return { data: data?.data || [], error, isLoading };
}

export function useNotificationUsage() {
  const { data, error, isLoading } = useSWR("/notifications/usage", fetcher);
  return { data: data?.data || null, error, isLoading };
}

export function useNotificationPreferences(username) {
  const url = `/notifications/preferences${toQuery({ username })}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useNotificationLogs(params = {}) {
  const url = `/notifications/logs${toQuery(params)}`;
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

export const markNotificationRead = (id) => ApiClient.post(`/notifications/${id}/read`);

export const markAllNotificationsRead = () => ApiClient.post("/notifications/read-all");

export const deleteNotification = (id) => ApiClient.delete(`/notifications/${id}`);

export const createNotification = (payload) => ApiClient.post("/notifications", payload);

export const setNotificationPreference = (payload) =>
  ApiClient.put("/notifications/preferences", payload);

export const deleteNotificationPreference = (channel, eventKey) =>
  ApiClient.delete(
    `/notifications/preferences/${encodeURIComponent(channel)}/${encodeURIComponent(eventKey)}`
  );

/* -------------------------------------------------------------------------- */
/* Templates                                                                   */
/* -------------------------------------------------------------------------- */

export function useNotificationTemplates() {
  const url = "/notifications/templates";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export const createNotificationTemplate = (payload) =>
  ApiClient.post("/notifications/templates", payload);

export const updateNotificationTemplate = (id, payload) =>
  ApiClient.put(`/notifications/templates/${id}`, payload);

export const deleteNotificationTemplate = (id) =>
  ApiClient.delete(`/notifications/templates/${id}`);

/* -------------------------------------------------------------------------- */
/* Campaigns                                                                   */
/* -------------------------------------------------------------------------- */

export function useCampaigns(params = {}) {
  const url = `/campaigns${toQuery(params)}`;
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

export function useCampaignRecipients(id) {
  const url = id ? `/campaigns/${id}/recipients` : null;
  const { data, error, isLoading } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, url };
}

export const createCampaign = (payload) => ApiClient.post("/campaigns", payload);

export const updateCampaign = (id, payload) => ApiClient.put(`/campaigns/${id}`, payload);

export const deleteCampaign = (id) => ApiClient.delete(`/campaigns/${id}`);

export const sendCampaign = (id, payload = {}) => ApiClient.post(`/campaigns/${id}/send`, payload);

export const cancelCampaign = (id) => ApiClient.post(`/campaigns/${id}/cancel`);

/* -------------------------------------------------------------------------- */
/* Report subscriptions                                                        */
/* -------------------------------------------------------------------------- */

export function useReportSubscriptions() {
  const url = "/report-subscriptions";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export const createReportSubscription = (payload) =>
  ApiClient.post("/report-subscriptions", payload);

export const updateReportSubscription = (id, payload) =>
  ApiClient.put(`/report-subscriptions/${id}`, payload);

export const deleteReportSubscription = (id) => ApiClient.delete(`/report-subscriptions/${id}`);

export const sendReportSubscriptionNow = (id) =>
  ApiClient.post(`/report-subscriptions/${id}/send`);

/* -------------------------------------------------------------------------- */
/* Operations                                                                  */
/* -------------------------------------------------------------------------- */

export function useOpsHealth() {
  const url = "/ops/health";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export function useOpsJobs() {
  const url = "/ops/jobs";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return {
    registered: data?.data?.registered || [],
    recentRuns: data?.data?.recentRuns || [],
    error,
    isLoading,
    mutate,
    url,
  };
}

export function useOpsUsage() {
  const url = "/ops/usage";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export function useOpsMetrics() {
  const url = "/ops/metrics";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export function useOpsAuditLogs(params = {}) {
  const url = `/ops/audit-logs${toQuery(params)}`;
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

export const runOpsJob = (name) => ApiClient.post(`/ops/jobs/${encodeURIComponent(name)}/run`);

/* -------------------------------------------------------------------------- */
/* Integrations                                                                */
/* -------------------------------------------------------------------------- */

export function useIntegrations() {
  const url = "/integrations";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useIntegrationStatus() {
  const { data, error, isLoading, mutate } = useSWR("/integrations/status", fetcher);
  return { data: data?.data || [], error, isLoading, mutate };
}

export function useIntegrationRuns(providerId) {
  const url = providerId ? `/integrations/${providerId}/runs` : null;
  const { data, error, isLoading } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, url };
}

export const enableIntegration = (providerId, payload) =>
  ApiClient.post(`/integrations/${providerId}/enable`, payload);

export const disableIntegration = (providerId) =>
  ApiClient.post(`/integrations/${providerId}/disable`);

export const updateIntegrationConfig = (providerId, config) =>
  ApiClient.put(`/integrations/${providerId}/config`, { config });

export const runIntegration = (providerId, payload = {}) =>
  ApiClient.post(`/integrations/${providerId}/run`, payload);
