/**
 * API helpers for the payments + communications screens.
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

/* --- gateways ------------------------------------------------------------ */

export const gatewaysApi = {
  list: () => ApiClient.get("/gateways"),
  credentials: () => ApiClient.get("/gateways/credentials"),
  save: (gateway, data) => ApiClient.put(`/gateways/${gateway}`, data),
  rotate: (gateway, data) => ApiClient.post(`/gateways/${gateway}/rotate`, data),
  remove: (gateway) => ApiClient.delete(`/gateways/${gateway}`),
  test: (gateway) => ApiClient.post(`/gateways/${gateway}/test`),
  upiQr: (data) => ApiClient.post("/gateways/upi-qr", data),
};

/* --- payment method discounts -------------------------------------------- */

export const methodDiscountsApi = {
  list: (params = {}) => ApiClient.get("/gateways/payment-method-discounts", { params }),
  get: (id) => ApiClient.get(`/gateways/payment-method-discounts/${id}`),
  create: (data) => ApiClient.post("/gateways/payment-method-discounts", data),
  update: (id, data) => ApiClient.patch(`/gateways/payment-method-discounts/${id}`, data),
  remove: (id) => ApiClient.delete(`/gateways/payment-method-discounts/${id}`),
  preview: (data) => ApiClient.post("/gateways/payment-method-discounts/preview", data),
};

/* --- POS profiles -------------------------------------------------------- */

export const posProfilesApi = {
  list: () => ApiClient.get("/pos-profiles"),
  get: (id) => ApiClient.get(`/pos-profiles/${id}`),
  create: (data) => ApiClient.post("/pos-profiles", data),
  update: (id, data) => ApiClient.patch(`/pos-profiles/${id}`, data),
  remove: (id) => ApiClient.delete(`/pos-profiles/${id}`),
  effective: (profileId) =>
    ApiClient.get("/pos-profiles/effective", {
      params: profileId ? { profile_id: profileId } : {},
    }),
};

/* --- e-mail -------------------------------------------------------------- */

export const emailTemplatesApi = {
  list: () => ApiClient.get("/email-templates"),
  get: (id) => ApiClient.get(`/email-templates/${id}`),
  create: (data) => ApiClient.post("/email-templates", data),
  update: (id, data) => ApiClient.patch(`/email-templates/${id}`, data),
  remove: (id) => ApiClient.delete(`/email-templates/${id}`),
  settings: () => ApiClient.get("/email-templates/settings"),
  saveSettings: (data) => ApiClient.put("/email-templates/settings", data),
  deleteSettings: () => ApiClient.delete("/email-templates/settings"),
  test: (data) => ApiClient.post("/email-templates/settings/test", data),
  send: (data) => ApiClient.post("/email-templates/send", data),
};

/* --- social -------------------------------------------------------------- */

export const socialApi = {
  integrations: () => ApiClient.get("/social/integrations"),
  createIntegration: (data) => ApiClient.post("/social/integrations", data),
  updateIntegration: (id, data) => ApiClient.patch(`/social/integrations/${id}`, data),
  removeIntegration: (id) => ApiClient.delete(`/social/integrations/${id}`),
  posts: (params = {}) => ApiClient.get("/social/posts", { params }),
  getPost: (id) => ApiClient.get(`/social/posts/${id}`),
  createPost: (data) => ApiClient.post("/social/posts", data),
  updatePost: (id, data) => ApiClient.patch(`/social/posts/${id}`, data),
  removePost: (id) => ApiClient.delete(`/social/posts/${id}`),
  publishDue: () => ApiClient.post("/social/publish"),
};

export default {
  gatewaysApi,
  methodDiscountsApi,
  posProfilesApi,
  emailTemplatesApi,
  socialApi,
};
