/**
 * API layer of the workforce feature area.
 *
 * Reads go through SWR, writes go through the shared `ApiClient`.
 */

import useSWR from "swr";
import ApiClient from "../../../helpers/ApiClient";

/** SWR fetcher: returns the parsed body. */
export const fetcher = (url) => ApiClient.get(url).then((res) => res.data);

/**
 * Build a query string, skipping empty values.
 * @param {object} params
 * @returns {string}
 */
export function toQuery(params = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    search.append(key, String(value));
  }
  const query = search.toString();
  return query ? `?${query}` : "";
}

/**
 * Format an integer minor-unit amount for display.
 * @param {number} minor
 * @param {string} currency
 * @returns {string}
 */
export const formatMinor = (minor, currency = "INR") => {
  const value = Number(minor) || 0;
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency,
    }).format(value / 100);
  } catch (e) {
    return (value / 100).toFixed(2);
  }
};

/**
 * The error message of a failed request.
 * @param {Error} error
 * @param {string} fallback
 * @returns {string}
 */
export const errorMessage = (error, fallback) =>
  error?.response?.data?.message || error?.message || fallback;

/**
 * Download a file from an authenticated endpoint.
 * @param {string} url
 * @param {string} filename
 */
export async function downloadFile(url, filename) {
  const response = await ApiClient.get(url, { responseType: "blob" });
  const blob = new Blob([response.data], { type: "text/csv;charset=utf-8;" });
  const urlObject = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = urlObject;
  link.setAttribute("download", filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(urlObject);
}

/**
 * Download a CSV endpoint as an XLSX workbook.
 * @param {string} url the CSV endpoint
 * @param {string} filename the name of the workbook (without extension)
 */
export async function downloadXlsx(url, filename) {
  const response = await ApiClient.get(url, { responseType: "text" });
  const csv = typeof response.data === "string" ? response.data : String(response.data || "");
  const rows = csv
    .split(/\r?\n/)
    .filter((line) => line.length > 0)
    .map((line) => line.split(","));

  const XLSX = await import("xlsx");
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, "Report");
  XLSX.writeFile(book, `${filename}.xlsx`);
}

/* -------------------------------------------------------------------------- */
/* Employees                                                                   */
/* -------------------------------------------------------------------------- */

export function useEmployees(params = {}) {
  const url = `/employees${toQuery(params)}`;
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

export function useEmployee(id) {
  const url = id ? `/employees/${id}` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export function useMyProfile() {
  const { data, error, isLoading, mutate } = useSWR("/employees/me", fetcher);
  return { data: data?.data || null, error, isLoading, mutate };
}

export function useLinkableLogins() {
  const { data, error, isLoading } = useSWR("/employees/logins", fetcher);
  return { data: data?.data || [], error, isLoading };
}

export const employeesApi = {
  list: (params = {}) => ApiClient.get("/employees", { params }),
  get: (id) => ApiClient.get(`/employees/${id}`),
  create: (payload) => ApiClient.post("/employees", payload),
  update: (id, payload) => ApiClient.patch(`/employees/${id}`, payload),
  terminate: (id, payload) => ApiClient.post(`/employees/${id}/terminate`, payload || {}),
  me: () => ApiClient.get("/employees/me"),
  logins: () => ApiClient.get("/employees/logins"),
};

/* -------------------------------------------------------------------------- */
/* Departments, positions, cost centres                                        */
/* -------------------------------------------------------------------------- */

export function useDepartments(includeInactive = false) {
  const url = `/employees/departments${toQuery({
    includeInactive: includeInactive ? "true" : "",
  })}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function usePositions(includeInactive = false) {
  const url = `/employees/positions${toQuery({
    includeInactive: includeInactive ? "true" : "",
  })}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useCostCenters(includeInactive = false) {
  const url = `/employees/cost-centers${toQuery({
    includeInactive: includeInactive ? "true" : "",
  })}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export const departmentsApi = {
  list: (params = {}) => ApiClient.get("/employees/departments", { params }),
  create: (payload) => ApiClient.post("/employees/departments", payload),
  update: (id, payload) => ApiClient.patch(`/employees/departments/${id}`, payload),
  remove: (id) => ApiClient.delete(`/employees/departments/${id}`),
  listPositions: (params = {}) => ApiClient.get("/employees/positions", { params }),
  createPosition: (payload) => ApiClient.post("/employees/positions", payload),
  updatePosition: (id, payload) => ApiClient.patch(`/employees/positions/${id}`, payload),
  removePosition: (id) => ApiClient.delete(`/employees/positions/${id}`),
  listCostCenters: (params = {}) => ApiClient.get("/employees/cost-centers", { params }),
  createCostCenter: (payload) => ApiClient.post("/employees/cost-centers", payload),
  updateCostCenter: (id, payload) => ApiClient.patch(`/employees/cost-centers/${id}`, payload),
  removeCostCenter: (id) => ApiClient.delete(`/employees/cost-centers/${id}`),
};

/* -------------------------------------------------------------------------- */
/* Attendance                                                                  */
/* -------------------------------------------------------------------------- */

export function useAttendance(params = {}) {
  const url = `/attendance${toQuery(params)}`;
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

export function useAttendanceSummary(params = {}) {
  const url = `/attendance/summary${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export function useVenueSecrets() {
  const { data, error, isLoading, mutate } = useSWR("/attendance/qr/secret", fetcher);
  return { data: data?.data || [], error, isLoading, mutate };
}

export const attendanceApi = {
  list: (params = {}) => ApiClient.get("/attendance", { params }),
  get: (id) => ApiClient.get(`/attendance/${id}`),
  summary: (params = {}) => ApiClient.get("/attendance/summary", { params }),
  clockIn: (payload) => ApiClient.post("/attendance/clock-in", payload),
  clockOut: (payload) => ApiClient.post("/attendance/clock-out", payload),
  startBreak: (payload) => ApiClient.post("/attendance/break/start", payload),
  endBreak: (payload) => ApiClient.post("/attendance/break/end", payload),
  bulkClockIn: (payload) => ApiClient.post("/attendance/bulk-clock-in", payload),
  correct: (id, payload) => ApiClient.patch(`/attendance/${id}`, payload),
  exportUrl: (params = {}) => `/attendance/export${toQuery(params)}`,
  listSecrets: () => ApiClient.get("/attendance/qr/secret"),
  generateSecret: (payload) => ApiClient.post("/attendance/qr/secret", payload),
  revokeSecret: (id) => ApiClient.post(`/attendance/qr/secret/${id}/revoke`),
  qrClockIn: (payload) => ApiClient.post("/attendance/qr/clock-in", payload),
};

/* -------------------------------------------------------------------------- */
/* Schedule                                                                    */
/* -------------------------------------------------------------------------- */

export function useShiftTemplates() {
  const { data, error, isLoading, mutate } = useSWR("/schedule/templates", fetcher);
  return { data: data?.data || [], error, isLoading, mutate };
}

export function useRoster(params = {}) {
  const url = `/schedule/roster${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useHolidays(params = {}) {
  const url = `/schedule/holidays${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export const scheduleApi = {
  listTemplates: () => ApiClient.get("/schedule/templates"),
  createTemplate: (payload) => ApiClient.post("/schedule/templates", payload),
  updateTemplate: (id, payload) => ApiClient.patch(`/schedule/templates/${id}`, payload),
  removeTemplate: (id) => ApiClient.delete(`/schedule/templates/${id}`),
  roster: (params = {}) => ApiClient.get("/schedule/roster", { params }),
  createWeek: (payload) => ApiClient.post("/schedule/roster/week", payload),
  copyWeek: (payload) => ApiClient.post("/schedule/roster/copy-week", payload),
  updateShift: (id, payload) => ApiClient.patch(`/schedule/roster/shifts/${id}`, payload),
  removeShift: (id) => ApiClient.delete(`/schedule/roster/shifts/${id}`),
  listHolidays: (params = {}) => ApiClient.get("/schedule/holidays", { params }),
  createHoliday: (payload) => ApiClient.post("/schedule/holidays", payload),
  updateHoliday: (id, payload) => ApiClient.patch(`/schedule/holidays/${id}`, payload),
  removeHoliday: (id) => ApiClient.delete(`/schedule/holidays/${id}`),
};

/* -------------------------------------------------------------------------- */
/* Leave                                                                       */
/* -------------------------------------------------------------------------- */

export function useLeaveTypes(includeInactive = false) {
  const url = `/leave/types${toQuery({
    includeInactive: includeInactive ? "true" : "",
  })}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useLeaveRequests(params = {}) {
  const url = `/leave/requests${toQuery(params)}`;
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

export function useLeaveBalances(params = {}) {
  const url = `/leave/balances${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useLeaveLedger(params = {}) {
  const url = `/leave/ledger${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export const leaveApi = {
  listTypes: (params = {}) => ApiClient.get("/leave/types", { params }),
  createType: (payload) => ApiClient.post("/leave/types", payload),
  updateType: (id, payload) => ApiClient.patch(`/leave/types/${id}`, payload),
  removeType: (id) => ApiClient.delete(`/leave/types/${id}`),
  listRequests: (params = {}) => ApiClient.get("/leave/requests", { params }),
  createRequest: (payload) => ApiClient.post("/leave/requests", payload),
  approveRequest: (id, payload) => ApiClient.post(`/leave/requests/${id}/approve`, payload || {}),
  rejectRequest: (id, payload) => ApiClient.post(`/leave/requests/${id}/reject`, payload || {}),
  cancelRequest: (id, payload) => ApiClient.post(`/leave/requests/${id}/cancel`, payload || {}),
  listBalances: (params = {}) => ApiClient.get("/leave/balances", { params }),
  setBalance: (payload) => ApiClient.post("/leave/balances", payload),
  ledger: (params = {}) => ApiClient.get("/leave/ledger", { params }),
};

/* -------------------------------------------------------------------------- */
/* Payroll                                                                     */
/* -------------------------------------------------------------------------- */

export function usePayProfiles(params = {}) {
  const url = `/payroll/pay-profiles${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function usePayrollRuns(params = {}) {
  const url = `/payroll/runs${toQuery(params)}`;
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

export function usePayrollRun(id) {
  const url = id ? `/payroll/runs/${id}` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export function useTipDistributions(params = {}) {
  const url = `/payroll/tips${toQuery(params)}`;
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

export function useLabourCost(params = {}) {
  const url = `/payroll/labour-cost${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export const payrollApi = {
  listPayProfiles: (params = {}) => ApiClient.get("/payroll/pay-profiles", { params }),
  createPayProfile: (payload) => ApiClient.post("/payroll/pay-profiles", payload),
  updatePayProfile: (id, payload) => ApiClient.patch(`/payroll/pay-profiles/${id}`, payload),
  removePayProfile: (id) => ApiClient.delete(`/payroll/pay-profiles/${id}`),
  listRuns: (params = {}) => ApiClient.get("/payroll/runs", { params }),
  createRun: (payload) => ApiClient.post("/payroll/runs", payload),
  getRun: (id) => ApiClient.get(`/payroll/runs/${id}`),
  processRun: (id) => ApiClient.post(`/payroll/runs/${id}/process`),
  approveRun: (id) => ApiClient.post(`/payroll/runs/${id}/approve`),
  payRun: (id) => ApiClient.post(`/payroll/runs/${id}/pay`),
  cancelRun: (id) => ApiClient.post(`/payroll/runs/${id}/cancel`),
  addAdjustment: (id, payload) => ApiClient.post(`/payroll/slips/${id}/adjustments`, payload),
  listTips: (params = {}) => ApiClient.get("/payroll/tips", { params }),
  createTip: (payload) => ApiClient.post("/payroll/tips", payload),
  approveTip: (id) => ApiClient.post(`/payroll/tips/${id}/approve`),
  payTip: (id) => ApiClient.post(`/payroll/tips/${id}/pay`),
  labourCost: (params = {}) => ApiClient.get("/payroll/labour-cost", { params }),
  labourCostExportUrl: (params = {}) => `/payroll/labour-cost/export${toQuery(params)}`,
};

export const commissionsApi = {
  saveRate: (data) => ApiClient.post("/commissions/rates", data),
  calculate: (data) => ApiClient.post("/commissions/calculate", data),
  createPayout: (data) => ApiClient.post("/commissions/payouts", data),
  approvePayout: (id) => ApiClient.post(`/commissions/payouts/${id}/approve`),
  payPayout: (id, data) => ApiClient.post(`/commissions/payouts/${id}/pay`, data),
};

export const contractsApi = {
  create: (data) => ApiClient.post("/contracts", data),
  update: (id, data) => ApiClient.put(`/contracts/${id}`, data),
  uploadDocument: (id, data) => ApiClient.post(`/contracts/${id}/documents`, data),
  getTemplate: (id) => ApiClient.get(`/contracts/templates/${id}`),
  saveTemplate: (id, data) => ApiClient.put(`/contracts/templates/${id}`, data),
  createTemplate: (data) => ApiClient.post("/contracts/templates", data),
  installPreset: (data) => ApiClient.post("/contracts/templates/presets/install", data),
  removeTemplate: (id) => ApiClient.delete(`/contracts/templates/${id}`),
};

export default {
  employeesApi,
  departmentsApi,
  attendanceApi,
  scheduleApi,
  leaveApi,
  payrollApi,
  commissionsApi,
  contractsApi,
};
