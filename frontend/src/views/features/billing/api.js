/**
 * API helpers for the billing screens.
 *
 * Every call goes through the shared `ApiClient` so the auth cookie, the
 * language header and the error shape stay consistent with the rest of the app.
 */

import ApiClient from "../../../helpers/ApiClient";

/** SWR fetcher: returns the parsed body. */
export const fetcher = (url) => ApiClient.get(url).then((res) => res.data);

/** Format an integer minor-unit amount for display. */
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

export const errorMessage = (error, fallback) =>
  error?.response?.data?.message || error?.message || fallback;

export const discountsApi = {
  list: (params = {}) => ApiClient.get("/discounts", { params }),
  get: (id) => ApiClient.get(`/discounts/${id}`),
  create: (data) => ApiClient.post("/discounts", data),
  update: (id, data) => ApiClient.patch(`/discounts/${id}`, data),
  remove: (id) => ApiClient.delete(`/discounts/${id}`),
  orderDiscounts: (orderId) => ApiClient.get(`/discounts/order/${orderId}`),
  apply: (orderId, data) => ApiClient.post(`/discounts/order/${orderId}/apply`, data),
  removeApplied: (id) => ApiClient.delete(`/discounts/applied/${id}`),
  reasons: () => ApiClient.get("/discounts/reasons"),
  saveReason: (data) => ApiClient.post("/discounts/reasons", data),
  updateReason: (id, data) => ApiClient.patch(`/discounts/reasons/${id}`, data),
  deleteReason: (id) => ApiClient.delete(`/discounts/reasons/${id}`),
  voidReasons: () => ApiClient.get("/discounts/void-reasons"),
  saveVoidReason: (data) => ApiClient.post("/discounts/void-reasons", data),
  updateVoidReason: (id, data) => ApiClient.patch(`/discounts/void-reasons/${id}`, data),
  deleteVoidReason: (id) => ApiClient.delete(`/discounts/void-reasons/${id}`),
};

export const couponsApi = {
  list: (params = {}) => ApiClient.get("/coupons", { params }),
  get: (id) => ApiClient.get(`/coupons/${id}`),
  create: (data) => ApiClient.post("/coupons", data),
  update: (id, data) => ApiClient.patch(`/coupons/${id}`, data),
  remove: (id) => ApiClient.delete(`/coupons/${id}`),
  validate: (data) => ApiClient.post("/coupons/validate", data),
  redeem: (data) => ApiClient.post("/coupons/redeem", data),
  redemptions: (params = {}) => ApiClient.get("/coupons/redemptions", { params }),
};

export const paymentsApi = {
  methods: (params = {}) => ApiClient.get("/payments/methods", { params }),
  saveMethod: (data) => ApiClient.post("/payments/methods", data),
  updateMethod: (id, data) => ApiClient.patch(`/payments/methods/${id}`, data),
  deleteMethod: (id) => ApiClient.delete(`/payments/methods/${id}`),
  gatewayCredentials: () => ApiClient.get("/payments/gateway-credentials"),
  saveGatewayCredentials: (data) => ApiClient.put("/payments/gateway-credentials", data),
  deleteGatewayCredentials: (gateway) => ApiClient.delete(`/payments/gateway-credentials/${gateway}`),
  list: (params = {}) => ApiClient.get("/payments", { params }),
  invoice: (invoiceId) => ApiClient.get(`/payments/invoice/${invoiceId}`),
  get: (id) => ApiClient.get(`/payments/${id}`),
  create: (data, idempotencyKey) =>
    ApiClient.post("/payments", data, {
      headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined,
    }),
  summary: (params = {}) => ApiClient.get("/payments/summary", { params }),
  refunds: (params = {}) => ApiClient.get("/payments/refunds", { params }),
  requestRefund: (paymentId, data) => ApiClient.post(`/payments/refunds/${paymentId}`, data),
  approveRefund: (id) => ApiClient.post(`/payments/refunds/${id}/approve`),
  rejectRefund: (id, data) => ApiClient.post(`/payments/refunds/${id}/reject`, data || {}),
  completeRefund: (id) => ApiClient.post(`/payments/refunds/${id}/complete`),
  tips: (invoiceId) => ApiClient.get(`/payments/tips/invoice/${invoiceId}`),
  addTip: (invoiceId, data) => ApiClient.post(`/payments/tips/invoice/${invoiceId}`, data),
  distributions: (params = {}) => ApiClient.get("/payments/tips/distributions", { params }),
  createDistribution: (data) => ApiClient.post("/payments/tips/distributions", data),
  approveDistribution: (id) => ApiClient.post(`/payments/tips/distributions/${id}/approve`),
  payDistribution: (id) => ApiClient.post(`/payments/tips/distributions/${id}/paid`),
  splits: (params = {}) => ApiClient.get("/payments/splits", { params }),
  previewSplit: (data) => ApiClient.post("/payments/splits/preview", data),
  split: (data) => ApiClient.post("/payments/splits", data),
  splitGroup: (groupKey) => ApiClient.get(`/payments/splits/${groupKey}`),
};

export const cashSessionApi = {
  list: (params = {}) => ApiClient.get("/cash-sessions", { params }),
  current: () => ApiClient.get("/cash-sessions/open"),
  open: (data) => ApiClient.post("/cash-sessions", data),
  close: (id, data) => ApiClient.post(`/cash-sessions/${id}/close`, data),
  movement: (id, data) => ApiClient.post(`/cash-sessions/${id}/movements`, data),
};

export const shiftApi = {
  list: (params = {}) => ApiClient.get("/shifts", { params }),
  current: () => ApiClient.get("/shifts/open"),
  open: (data) => ApiClient.post("/shifts", data),
  close: (id, data) => ApiClient.post(`/shifts/${id}/close`, data),
};

export const dayCloseApi = {
  businessDate: (params = {}) => ApiClient.get("/day-close/business-date", { params }),
  preview: (params = {}) => ApiClient.get("/day-close", { params }),
  status: (params = {}) => ApiClient.get("/day-close/status", { params }),
  close: (data) => ApiClient.post("/day-close", data),
};

export const gstApi = {
  templates: () => ApiClient.get("/gst/tax-templates"),
  template: (id) => ApiClient.get(`/gst/tax-templates/${id}`),
  saveTemplate: (data) => ApiClient.post("/gst/tax-templates", data),
  updateTemplate: (id, data) => ApiClient.patch(`/gst/tax-templates/${id}`, data),
  deleteTemplate: (id) => ApiClient.delete(`/gst/tax-templates/${id}`),
  hsnCodes: () => ApiClient.get("/gst/hsn-codes"),
  saveHsnCode: (data) => ApiClient.post("/gst/hsn-codes", data),
  updateHsnCode: (id, data) => ApiClient.patch(`/gst/hsn-codes/${id}`, data),
  deleteHsnCode: (id) => ApiClient.delete(`/gst/hsn-codes/${id}`),
  fiscalYears: () => ApiClient.get("/gst/fiscal-years"),
  saveFiscalYear: (data) => ApiClient.post("/gst/fiscal-years", data),
  currentFiscalYear: () => ApiClient.get("/gst/fiscal-years/current"),
  billSeries: (params = {}) => ApiClient.get("/gst/bill-series", { params }),
  saveBillSeries: (data) => ApiClient.post("/gst/bill-series", data),
  nextBillNumber: (data) => ApiClient.post("/gst/bill-series/next-number", data),
  gstr1: (params = {}) => ApiClient.get("/gst/gstr1", { params }),
  compute: (data) => ApiClient.post("/gst/compute", data),
};

export const numberPolicyApi = {
  list: () => ApiClient.get("/number-policies"),
  save: (data) => ApiClient.post("/number-policies", data),
  update: (id, data) => ApiClient.patch(`/number-policies/${id}`, data),
  remove: (id) => ApiClient.delete(`/number-policies/${id}`),
  preview: (params = {}) => ApiClient.get("/number-policies/preview", { params }),
};

export const posApi = {
  checkout: (data, idempotencyKey) =>
    ApiClient.post("/pos/checkout", data, {
      headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined,
    }),
  voidOrder: (orderId, data) => ApiClient.post(`/pos/void/order/${orderId}`, data),
  voidOrderItem: (orderItemId, data) =>
    ApiClient.post(`/pos/void/order-item/${orderItemId}`, data),
};

export const coversApi = {
  sell: (data) => ApiClient.post("/covers/sell", data),
  redeem: (data) => ApiClient.post("/covers/redeem", data),
};

export const closingCyclesApi = {
  saveConfig: (data) => ApiClient.put("/closing-cycles/config", data),
  startClosing: (data) => ApiClient.post("/closing-cycles/start-closing", data),
  completeClose: (data) => ApiClient.post("/closing-cycles/complete-close", data),
};

export default {
  discountsApi,
  couponsApi,
  paymentsApi,
  cashSessionApi,
  shiftApi,
  dayCloseApi,
  gstApi,
  numberPolicyApi,
  posApi,
  coversApi,
  closingCyclesApi,
};
