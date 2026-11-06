/**
 * API layer of the platform feature area (setup wizard, storage usage, support
 * desk, announcements, agency, security alerts, client errors, two factor
 * authentication, support access and the account switcher).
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
/* Setup wizard                                                                  */
/* -------------------------------------------------------------------------- */

export function useWizardState() {
  const url = "/setup-wizard";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export const saveWizardStep = (step, payload) =>
  ApiClient.post(`/setup-wizard/steps/${step}`, { data: payload });

export const validateWizardStep = (step, payload) =>
  ApiClient.post(`/setup-wizard/steps/${step}/validate`, { data: payload });

export const goToWizardStep = (step) => ApiClient.post(`/setup-wizard/goto/${step}`);

export const completeWizard = () => ApiClient.post("/setup-wizard/complete");

export const resetWizard = () => ApiClient.delete("/setup-wizard");

/* -------------------------------------------------------------------------- */
/* Storage quota                                                                 */
/* -------------------------------------------------------------------------- */

export function useStorageUsage() {
  const url = "/storage-quota/usage";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export function useStorageHistory() {
  const url = "/storage-quota/history";
  const { data, error, isLoading } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, url };
}

export const measureStorage = () => ApiClient.post("/storage-quota/measure");

export const checkStorageQuota = (payload) => ApiClient.post("/storage-quota/check", payload);

export const setStorageQuota = (payload) => ApiClient.put("/storage-quota/quota", payload);

/* -------------------------------------------------------------------------- */
/* Support desk                                                                  */
/* -------------------------------------------------------------------------- */

export function useConversations(params = {}) {
  const url = `/support/conversations${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return {
    data: data?.rows || [],
    total: data?.total || 0,
    error,
    isLoading,
    mutate,
    url,
  };
}

export function useConversation(id) {
  const url = id ? `/support/conversations/${id}` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export const createConversation = (payload) => ApiClient.post("/support/conversations", payload);

export const postMessage = (id, payload) =>
  ApiClient.post(`/support/conversations/${id}/messages`, payload);

export const setConversationStatus = (id, status) =>
  ApiClient.patch(`/support/conversations/${id}/status`, { status });

export const markConversationRead = (id) => ApiClient.post(`/support/conversations/${id}/read`);

/* -------------------------------------------------------------------------- */
/* Support access grants                                                         */
/* -------------------------------------------------------------------------- */

export function useSupportGrants() {
  const url = "/support/access-grants";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export const createSupportGrant = (payload) => ApiClient.post("/support/access-grants", payload);

export const revokeSupportGrant = (id) => ApiClient.delete(`/support/access-grants/${id}`);

/* -------------------------------------------------------------------------- */
/* Announcements                                                                 */
/* -------------------------------------------------------------------------- */

export function useAnnouncements() {
  const url = "/announcements";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export const dismissAnnouncement = (id) => ApiClient.post(`/announcements/${id}/dismiss`);

export function useAllAnnouncements(params = {}) {
  const url = `/announcements/admin${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return {
    data: data?.rows || [],
    total: data?.total || 0,
    error,
    isLoading,
    mutate,
    url,
  };
}

export const createAnnouncement = (payload) => ApiClient.post("/announcements/admin", payload);

export const publishAnnouncement = (id, publish = true) =>
  ApiClient.post(`/announcements/admin/${id}/publish`, { publish });

export const deleteAnnouncement = (id) => ApiClient.delete(`/announcements/admin/${id}`);

/* -------------------------------------------------------------------------- */
/* Agency                                                                         */
/* -------------------------------------------------------------------------- */

export function useAgents(params = {}) {
  const url = `/agency${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return {
    data: data?.rows || [],
    total: data?.total || 0,
    error,
    isLoading,
    mutate,
    url,
  };
}

export function useAgentDashboard(id) {
  const url = id ? `/agency/${id}/dashboard` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export const createAgent = (payload) => ApiClient.post("/agency", payload);

export const updateAgent = (id, payload) => ApiClient.put(`/agency/${id}`, payload);

export const assignAgentTenants = (id, tenantIds) =>
  ApiClient.post(`/agency/${id}/tenants`, { tenantIds });

export const unassignAgentTenant = (id, tenantId) =>
  ApiClient.delete(`/agency/${id}/tenants/${tenantId}`);

/* -------------------------------------------------------------------------- */
/* Platform console (revenue + tenant lifecycle)                                 */
/* -------------------------------------------------------------------------- */

export function usePlatformRevenue() {
  const url = "/agency/platform/mrr";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export function useTenantLifecycle(id) {
  const url = id ? `/agency/platform/tenants/${id}` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export const lockTenant = (id, payload) => ApiClient.post(`/agency/platform/tenants/${id}/lock`, payload);

export const unlockTenant = (id) => ApiClient.post(`/agency/platform/tenants/${id}/unlock`);

/* -------------------------------------------------------------------------- */
/* Security alerts                                                                */
/* -------------------------------------------------------------------------- */

export function useSecurityAlerts(params = {}) {
  const url = `/client-errors/security-alerts${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return {
    data: data?.rows || [],
    total: data?.total || 0,
    error,
    isLoading,
    mutate,
    url,
  };
}

export const setAlertStatus = (id, status) =>
  ApiClient.patch(`/client-errors/security-alerts/${id}`, { status });

export const scanSecurityAlerts = (sinceDays) =>
  ApiClient.post("/client-errors/security-alerts/scan", { sinceDays });

/* -------------------------------------------------------------------------- */
/* Client errors + bug reports                                                     */
/* -------------------------------------------------------------------------- */

export function useClientErrors(params = {}) {
  const url = `/client-errors${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return {
    data: data?.rows || [],
    total: data?.total || 0,
    error,
    isLoading,
    mutate,
    url,
  };
}

export function useClientErrorRoutes() {
  const url = "/client-errors/routes";
  const { data, error, isLoading } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, url };
}

export const reportClientError = (payload) => ApiClient.post("/client-errors", payload);

export function useBugReports(params = {}) {
  const url = `/client-errors/bug-reports${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return {
    data: data?.rows || [],
    total: data?.total || 0,
    error,
    isLoading,
    mutate,
    url,
  };
}

export const createBugReport = (payload) => ApiClient.post("/client-errors/bug-reports", payload);

export const setBugReportStatus = (id, status) =>
  ApiClient.patch(`/client-errors/bug-reports/${id}`, { status });

/* -------------------------------------------------------------------------- */
/* Two factor authentication                                                       */
/* -------------------------------------------------------------------------- */

export function useTwoFactorStatus() {
  const url = "/two-factor/status";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export const enrollTwoFactor = () => ApiClient.post("/two-factor/enroll");

export const confirmTwoFactor = (code) => ApiClient.post("/two-factor/confirm", { code });

export const disableTwoFactor = () => ApiClient.post("/two-factor/disable");

export const regenerateRecoveryCodes = () => ApiClient.post("/two-factor/recovery-codes");

export const verifyLoginChallenge = (challengeToken, code) =>
  ApiClient.post("/two-factor/verify-login", { challengeToken, code });

export function useTwoFactorTenantSettings() {
  const url = "/two-factor/tenant-settings";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export const setTwoFactorTenantSettings = (payload) =>
  ApiClient.put("/two-factor/tenant-settings", payload);

/* -------------------------------------------------------------------------- */
/* Account identity + idle timeout                                                */
/* -------------------------------------------------------------------------- */

export function useAccount() {
  const url = "/account-identity/me";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export const switchAccountTenant = (tenantId) =>
  ApiClient.post("/account-identity/switch-tenant", { tenantId });

export const signOutAccount = () => ApiClient.post("/account-identity/signout");

export function useIdleTimeout() {
  const url = "/account-identity/idle-timeout";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export const setIdleTimeout = (payload) => ApiClient.put("/account-identity/idle-timeout", payload);

/* -------------------------------------------------------------------------- */
/* Dashboard customizer (per-user workspace layout)                              */
/* -------------------------------------------------------------------------- */

export function useDashboardLayout() {
  const url = "/dashboard-layout";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export const saveDashboardLayout = (layout) => ApiClient.put("/dashboard-layout", { layout });

export const resetDashboardLayout = () => ApiClient.delete("/dashboard-layout");

/* -------------------------------------------------------------------------- */
/* Signed offline licence + white-label offline branding                         */
/* -------------------------------------------------------------------------- */

export function useLicence() {
  const url = "/platform/licence";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export function useOfflineBranding() {
  const url = "/platform/licence/offline-branding";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export const refreshSession = () => ApiClient.post("/auth/refresh-token");
export const submitContact = (payload) => ApiClient.post("/support/contact", payload);
