import axios from "axios";
import { API } from "../config/config";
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
    // Add 'lang' as a query parameter from localStorage. getLanguage() only
    // returns a supported code, and encodeURIComponent keeps even that value
    // from altering the query string (e.g. injecting &, # or ?).
    const lang = getLanguage();

    if (lang) {
      const separator = config.url.includes("?") ? "&" : "?";
      config.url = `${config.url}${separator}lang=${encodeURIComponent(lang)}`;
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

/* Response interceptor: a 401 triggers a single-flight token refresh and
 * retries the original request once (_retry). Refresh calls themselves are
 * never retried, and `useAuth` polling shares the same single-flight promise,
 * so concurrent 401s cannot issue duplicate refresh POSTs or force a logout.
 * A dead refresh token revokes the server session and evicts local data before
 * redirecting. A 402 redirects to the re-subscribe page. Every other status —
 * including 403, which this API uses for permission/subscription/CSRF denials
 * that a token refresh cannot fix — is surfaced to the caller unchanged. */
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
    // The sign-out POST issued by performForcedLogout must never re-enter the
    // refresh / forced-logout flow (it may 401 when the session is already dead).
    if (originalRequest.skipAuthRefresh) {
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

      try {
        await doRefresh();
        return apiClient(originalRequest);
      } catch (refreshError) {
        // Benign cross-tab rotation race: the superseded cookie was rejected
        // with 401 {code:"TOKEN_ALREADY_ROTATED"} inside the server's grace
        // window and the session was NOT revoked. The shared cookie jar already
        // holds the freshly rotated token, so retry the original request once
        // with it instead of forcing a logout. `_retry` is already true, so this
        // is a single retry that cannot re-enter the refresh flow.
        if (refreshError?.response?.data?.code === "TOKEN_ALREADY_ROTATED") {
          return apiClient(originalRequest);
        }
        // Refresh token is dead: revoke server session and evict local data
        // before redirecting so no tenant data survives on a shared till.
        const { performForcedLogout } = await import("../utils/logoutEviction");
        await performForcedLogout();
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