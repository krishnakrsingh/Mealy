import axios from "axios";
import { API } from "../config/config";
import Cookie from "js-cookie";
import {
  getUserDetailsInLocalStorage,
  saveUserDetailsInLocalStorage,
} from "./UserDetails";
import { getLanguage } from "./LocalizationHelper";

const apiClient = axios.create({
  baseURL: API,
});

/* Double-submit CSRF token. The cookie is SameSite=Lax, but when the SPA and
   the API are on different origins the token is the barrier: a cross-site
   page can carry the cookie, it cannot read it, so it cannot send the
   matching header. */
let csrfCache = null;
let csrfInflight = null;

async function getCsrfToken() {
  if (csrfCache) return csrfCache;
  if (!csrfInflight) {
    csrfInflight = apiClient
      .get("/auth/csrf")
      .then((res) => {
        csrfCache = res?.data?.csrfToken || null;
        return csrfCache;
      })
      .catch(() => null)
      .finally(() => {
        csrfInflight = null;
      });
  }
  return csrfInflight;
}

if (typeof window !== "undefined") {
  /* a stale token is worse than none — restart clean after a sign-out */
  window.addEventListener("beforeunload", () => {
    csrfCache = null;
  });
}

apiClient.interceptors.request.use(
  async (config) => {
    // Add 'lang' as a query parameter from localStorage
    const lang = getLanguage();  // Get 'lang' from localStorage

    if (lang) {
      const separator = config.url.includes('?') ? '&' : '?'; // Check if the URL already has query params
      config.url = `${config.url}${separator}lang=${lang}`;  // Append the 'lang' query param
    }

    if (config.withCredentials === undefined) {
    config.withCredentials = true;
  }

    const method = (config.method || "get").toLowerCase();
    if (!["get", "head", "options"].includes(method) && !config.skipCsrf) {
      const token = await getCsrfToken();
      if (token) {
        config.headers = config.headers || {};
        config.headers["X-CSRF-Token"] = token;
      }
    }
    return config;
  },
  (error) => Promise.reject(error)
);

let retryCounter = 0;

/* Single-flight token refresh. Prod rotates the refresh token on every
 * refresh (strict, single-use, tombstone replay revokes all sessions), so
 * two concurrent POSTs with the same refresh cookie race: the winner
 * rotates, the loser replays the tombstoned hash and is treated as theft.
 * Every caller — this interceptor and `useAuth` (mount / focus /
 * route-change triggers) — funnels through `refreshAccessToken()` so only
 * ONE refresh POST is ever in flight globally; concurrent callers await
 * the shared promise instead of issuing a second POST. */
/* Single-flight lives in controllers/auth.controller.js (refreshAccessToken)
 * so the interceptor and useAuth share one POST globally. Loaded lazily
 * here to avoid a static circular import (controller imports this client). */
let refreshInFlightPromise = null;
function doRefresh() {
  if (!refreshInFlightPromise) {
    refreshInFlightPromise = (async () => {
      try {
        const { refreshAccessToken } = await import("../controllers/auth.controller.js");
        return await refreshAccessToken();
      } finally {
        refreshInFlightPromise = null;
      }
    })();
  }
  return refreshInFlightPromise;
}

/* Response interceptor (M1, restored): 401/403 triggers a single-flight
 * token refresh and retries the original request once (_retry); after 3
 * consecutive failures the user is signed out. A 402 means the tenant
 * subscription is not active and redirects to the re-subscribe page.
 * Refresh calls themselves are never retried, so a dead refresh token
 * cannot loop. `useAuth` polling is kept as a second line of defence,
 * now sharing the same single-flight promise above. */
apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const status = error.response?.status;
    const originalRequest = error.config;
    if (!status || !originalRequest) {
      return Promise.reject(error);
    }
    if (String(originalRequest.url || "").includes("refresh-token")) {
      return Promise.reject(error);
    }

    const user = getUserDetailsInLocalStorage();
    const role = user?.role || "";

    if (status === 402) {
      // payment required, subscription is not active
      if (typeof window !== "undefined") {
        window.location.href = "/dashboard/inactive-subscription";
      }
      return Promise.reject(error);
    }

    if (status === 401 && !originalRequest._retry) {
      originalRequest._retry = true;

      retryCounter += 1;

      if (retryCounter > 3) {
        Cookie.remove("restroprosaas__authenticated");
        if (typeof window !== "undefined") {
          window.location.href = role === "superadmin" ? "/superadmin" : "/login";
        }
        return Promise.reject(error);
      }

      try {
        await doRefresh();
        retryCounter = 0;
        return apiClient(originalRequest);
      } catch (refreshError) {
        // Handle refresh token error (e.g., redirect to login)
        if (typeof window !== "undefined") {
          window.location.href = role === "superadmin" ? "/superadmin" : "/login";
        }
        return Promise.reject(refreshError);
      }
    }
    return Promise.reject(error);
  }
);

export default apiClient;