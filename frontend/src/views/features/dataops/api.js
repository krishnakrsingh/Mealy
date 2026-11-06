/**
 * API layer of the data operations feature area (import, export, files and the
 * tenant data lifecycle).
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
/* Import                                                                       */
/* -------------------------------------------------------------------------- */

export function useImportEntities() {
  const url = "/imports/entities";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useImportEntity(entity) {
  const url = entity ? `/imports/entities/${encodeURIComponent(entity)}` : null;
  const { data, error, isLoading } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, url };
}

export function useImportJobs(params = {}) {
  const url = `/imports/jobs${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useImportJob(id, options = {}) {
  const url = id ? `/imports/jobs/${id}` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher, {
    refreshInterval: options.poll ? 3000 : 0,
  });
  return { data: data?.data || null, error, isLoading, mutate, url };
}

/** Propose a column mapping for an unknown file. */
export const autoMapHeaders = (entity, headers) =>
  ApiClient.post(`/imports/entities/${encodeURIComponent(entity)}/auto-map`, { headers });

/** A dry run: the review of the file, nothing is written. */
export const previewImport = (payload) => ApiClient.post("/imports/preview", payload);

/** Import the good rows of a file. */
export const runImport = (payload) => ApiClient.post("/imports/run", payload);

/** Queue an asynchronous import. */
export const createImportJob = (payload) => ApiClient.post("/imports/jobs", payload);

/** Run a queued import job right away. */
export const runImportJob = (id) => ApiClient.post(`/imports/jobs/${id}/run`);

/** The URL of the blank template of an entity. */
export const templateUrl = (entity) => `/imports/entities/${encodeURIComponent(entity)}/template`;

/* -------------------------------------------------------------------------- */
/* Export                                                                       */
/* -------------------------------------------------------------------------- */

export function useExportEntities() {
  const url = "/exports/entities";
  const { data, error, isLoading } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, url };
}

/** Download an export as a blob. */
export const downloadExport = (entity, params = {}) =>
  ApiClient.get(`/exports/${encodeURIComponent(entity)}`, {
    params,
    responseType: "blob",
  });

/** Download a report as a blob. */
export const downloadReport = (reportId, params = {}) =>
  ApiClient.get(`/exports/report/${encodeURIComponent(reportId)}`, {
    params,
    responseType: "blob",
  });

export const getReportData = (reportId, params = {}) =>
  ApiClient.get(`/reports/${encodeURIComponent(reportId)}`, { params });

/* -------------------------------------------------------------------------- */
/* Files                                                                        */
/* -------------------------------------------------------------------------- */

export function useFiles(params = {}) {
  const url = `/files${toQuery(params)}`;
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

export function useFileFolders() {
  const url = "/files/folders";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useStorageUsage() {
  const url = "/files/usage";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

/** Upload a file. */
export const uploadFile = (formData) =>
  ApiClient.post("/files", formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });

export const starFile = (id, starred) => ApiClient.patch(`/files/${id}/star`, { starred });

export const setFileTags = (id, tags) => ApiClient.patch(`/files/${id}/tags`, { tags });

export const moveFile = (id, folder) => ApiClient.patch(`/files/${id}/move`, { folder });

export const renameFile = (id, name) => ApiClient.patch(`/files/${id}/rename`, { name });

export const deleteFile = (id) => ApiClient.delete(`/files/${id}`);

export const restoreFile = (id) => ApiClient.post(`/files/${id}/restore`);

export const purgeFile = (id) => ApiClient.delete(`/files/${id}/purge`);

export const bulkFiles = (payload) => ApiClient.post("/files/bulk", payload);

/** The URL of the content of a file. */
export const fileDownloadUrl = (id) => `/files/${id}/download`;

/** The URL of the inline preview of a file. */
export const filePreviewUrl = (id) => `/files/${id}/preview`;

/* -------------------------------------------------------------------------- */
/* Tenant data lifecycle                                                        */
/* -------------------------------------------------------------------------- */

export function useTenantDataStatus() {
  const url = "/tenant-data/status";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export function usePurgePlan(options = {}) {
  const url = "/tenant-data/purge/plan";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher, {
    refreshInterval: options.poll ? 0 : 0,
  });
  return { data: data?.data || null, error, isLoading, mutate, url };
}

/** Export everything that belongs to the tenant. */
export const exportTenantData = () =>
  ApiClient.get("/tenant-data/export", { responseType: "blob" });

/** The irreversible purge — the name of the tenant has to be re-typed. */
export const purgeTenant = (confirmation) =>
  ApiClient.post("/tenant-data/purge", { confirmation });

export const archiveTenant = () => ApiClient.post("/tenant-data/archive");

export const unarchiveTenant = () => ApiClient.post("/tenant-data/unarchive");
