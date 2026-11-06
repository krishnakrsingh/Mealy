/**
 * API layer of the core feature area (outlets, roles, feature flags, staff
 * invitations, audit trail).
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
/* Outlets                                                                     */
/* -------------------------------------------------------------------------- */

export function useOutlets(includeInactive = false) {
  const url = `/outlets${toQuery({ includeInactive: includeInactive ? "true" : "" })}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useOutlet(id) {
  const url = id ? `/outlets/${id}` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export const createOutlet = (payload) => ApiClient.post("/outlets", payload);

export const updateOutlet = (id, payload) => ApiClient.put(`/outlets/${id}`, payload);

export const setDefaultOutlet = (id) => ApiClient.patch(`/outlets/${id}/default`);

export const setOutletStatus = (id, isActive) =>
  ApiClient.patch(`/outlets/${id}/status`, { isActive });

export const deleteOutlet = (id) => ApiClient.delete(`/outlets/${id}`);

export const seedDefaultOutlet = (payload = {}) => ApiClient.post("/outlets/seed-default", payload);

/* -------------------------------------------------------------------------- */
/* Roles & permissions                                                         */
/* -------------------------------------------------------------------------- */

export function useRoles() {
  const url = "/roles";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function usePermissionCatalogue() {
  const url = "/roles/permissions";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return {
    data: data?.data?.permissions || [],
    modules: data?.data?.modules || [],
    error,
    isLoading,
    mutate,
    url,
  };
}

export function useTenantUsers() {
  const url = "/roles/users";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useUserRoles(username) {
  const url = username ? `/roles/users/${encodeURIComponent(username)}` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return {
    data: data?.data || null,
    error,
    isLoading,
    mutate,
    url,
  };
}

export const createRole = (payload) => ApiClient.post("/roles", payload);

export const updateRole = (id, payload) => ApiClient.put(`/roles/${id}`, payload);

export const deleteRole = (id) => ApiClient.delete(`/roles/${id}`);

export const setRolePermissions = (id, permissionCodes) =>
  ApiClient.put(`/roles/${id}/permissions`, { permissionCodes });

export const assignRole = (username, roleId) =>
  ApiClient.post(`/roles/users/${encodeURIComponent(username)}`, { role_id: roleId });

export const removeRole = (username, roleId) =>
  ApiClient.delete(`/roles/users/${encodeURIComponent(username)}/${roleId}`);

export const setUserPermissions = (username, { grant = [], revoke = [] }) =>
  ApiClient.put(`/roles/users/${encodeURIComponent(username)}/permissions`, { grant, revoke });

export const seedDefaultRoles = () => ApiClient.post("/roles/seed-defaults");

/* -------------------------------------------------------------------------- */
/* Feature flags                                                               */
/* -------------------------------------------------------------------------- */

export function useFeatureFlags() {
  const url = "/feature-flags";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useFeatureFlagAudit(featureCode) {
  const url = `/feature-flags/audit/list${toQuery({ featureCode, limit: 20 })}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export const setFeatureFlag = (code, enabled) =>
  ApiClient.put(`/feature-flags/${code}`, { enabled });

/* -------------------------------------------------------------------------- */
/* Staff invitations                                                           */
/* -------------------------------------------------------------------------- */

export function useStaffInvites(params = {}) {
  const url = `/staff-invites${toQuery(params)}`;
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

export const createStaffInvite = (payload) => ApiClient.post("/staff-invites", payload);

export const revokeStaffInvite = (id) => ApiClient.post(`/staff-invites/${id}/revoke`);

/* -------------------------------------------------------------------------- */
/* Audit trail                                                                 */
/* -------------------------------------------------------------------------- */

export function useAuditLogs(params = {}) {
  const url = `/audit${toQuery(params)}`;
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

export function useAuditFilters() {
  const url = "/audit/filters";
  const { data, error, isLoading } = useSWR(url, fetcher);
  return {
    actions: data?.data?.actions || [],
    entities: data?.data?.entities || [],
    usernames: data?.data?.usernames || [],
    error,
    isLoading,
    url,
  };
}
