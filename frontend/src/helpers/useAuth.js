import { useCallback, useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  clearUserDetailsInLocalStorage,
  getUserDetailsInLocalStorage,
} from "./UserDetails";
import Cookie from "js-cookie";
import { refreshAccessToken } from "../controllers/auth.controller";

/* Proactive polling must not rotate the refresh token on every
 * mount/focus/route-change burst. After a successful refresh, skip further
 * proactive attempts for 30s; the reactive path (ApiClient's 401
 * interceptor) always calls `refreshAccessToken()` immediately, so an
 * expired access token is still refreshed without waiting out the window. */
const MIN_PROACTIVE_INTERVAL_MS = 30 * 1000;
let lastProactiveSuccessAt = 0;

export default function useAuth() {
  const location = useLocation();
  const navigate = useNavigate();
  const navigatingRef = useRef(false);

  const safeRefresh = useCallback(async () => {
    if (Date.now() - lastProactiveSuccessAt < MIN_PROACTIVE_INTERVAL_MS) {
      return;
    }
    try {
      /* Single-flight: if an interceptor refresh is already in flight,
       * `refreshAccessToken()` returns the shared promise instead of
       * issuing a second POST with the same (about-to-rotate) cookie. */
      await refreshAccessToken();
      lastProactiveSuccessAt = Date.now();
    } catch (error) {
      console.error("Token refresh failed:", error);

      // optional: clear auth state / storage
      // localStorage.clear();

      const user = getUserDetailsInLocalStorage();
      if (!user) return;
      if (location.pathname === "/refresh" || location.pathname === "/login") return;
      if (navigatingRef.current) return;
      navigatingRef.current = true;
      Cookie.remove("restroprosaas__authenticated");
      navigate("/refresh", { replace: true });
    }
  }, [navigate, location.pathname]);

  // p1 + p2: initial token + refresh every 13 minutes
  useEffect(() => {
    safeRefresh();

    const id = setInterval(() => {
      safeRefresh();
    }, 13 * 60 * 1000); // 13 minutes

    return () => clearInterval(id);
  }, [safeRefresh]);

  // p3: get token when window activity changes
  useEffect(() => {
    const handleActivity = () => {
      if (document.hidden) return;
      safeRefresh();
    };

    window.addEventListener("focus", handleActivity);
    document.addEventListener("visibilitychange", handleActivity);

    return () => {
      window.removeEventListener("focus", handleActivity);
      document.removeEventListener("visibilitychange", handleActivity);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [safeRefresh]);

  // Token refresh is managed proactively on a 13-minute cadence (before the 15-min JWT expires)
  // and reactively via ApiClient's 401 response interceptor when an access token expires.
  // We do NOT refresh on every path transition, avoiding token thrashing and race conditions.
}
