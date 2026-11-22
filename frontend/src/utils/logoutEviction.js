import Cookie from "js-cookie";
import {
  clearUserDetailsInLocalStorage,
  getUserDetailsInLocalStorage,
} from "../helpers/UserDetails";
import { disconnectSocket } from "./socket";
import { stop as stopSync } from "../infrastructure/offline/syncService";
import { closeDatabase } from "../infrastructure/offline/idb";

/**
 * M2: evict PWA cache entries, the terminal IndexedDB and the live socket
 * when the user signs out, so the next tenant on a shared terminal never
 * sees the previous tenant's cached dashboard/master data.
 *
 * Cache names starting with `restropro-` are the Workbox caches defined in
 * vite.config.js (restropro-api, restropro-api-dashboard,
 * restropro-master-data, ...). The app shell / service worker itself is
 * left untouched so offline shell still works.
 *
 * The terminal database name must match DB_NAME in
 * src/infrastructure/offline/idb.js.
 */
const TERMINAL_DB_NAME = "restropro-terminal";

function deleteTerminalDatabase() {
  if (
    typeof indexedDB === "undefined" ||
    !indexedDB ||
    typeof indexedDB.deleteDatabase !== "function"
  ) {
    return Promise.resolve(false);
  }

  return new Promise((resolve) => {
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    // Never block the sign-out flow on a blocked delete.
    const timer = setTimeout(() => done(false), 5000);
    const finish = (value) => {
      clearTimeout(timer);
      done(value);
    };

    try {
      const request = indexedDB.deleteDatabase(TERMINAL_DB_NAME);
      request.onsuccess = () => finish(true);
      request.onerror = () => {
        console.warn(
          "[logoutEviction] IndexedDB delete failed:",
          request.error?.name || request.error || "error"
        );
        finish(false);
      };
      request.onblocked = () => {
        console.warn(
          "[logoutEviction] IndexedDB delete blocked (another connection is open):",
          TERMINAL_DB_NAME
        );
        finish(false);
      };
    } catch (error) {
      console.warn("[logoutEviction] IndexedDB delete failed:", error?.message || error);
      finish(false);
    }
  });
}

export async function evictOnLogout() {
  disconnectSocket();

  try {
    // Stop the sync worker before evicting the local store: no heartbeat or
    // force push may run while the database is being deleted.
    stopSync();
  } catch (error) {
    console.warn("[logoutEviction] stopSync failed:", error?.message || error);
  }

  if (typeof window !== "undefined" && "caches" in window) {
    try {
      const names = await window.caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith("restropro-"))
          .map((name) => window.caches.delete(name))
      );
    } catch (error) {
      // Cache eviction is best-effort: never block the sign-out flow.
      console.warn("[logoutEviction] cache eviction failed:", error?.message || error);
    }
  }

  try {
    // Close our own connection first, otherwise deleteDatabase blocks.
    try {
      await closeDatabase();
    } catch (error) {
      console.warn("[logoutEviction] closeDatabase failed:", error?.message || error);
    }
    await deleteTerminalDatabase();
  } catch (error) {
    console.warn("[logoutEviction] IndexedDB eviction failed:", error?.message || error);
  }
}

/* Single central forced-logout path for every non-explicit logout: the 401
 * response interceptor, a failed proactive refresh (useAuth) and the
 * no-access page. Previously these paths only dropped the auth cookie /
 * localStorage user while leaving the restropro-* cache and the terminal
 * IndexedDB intact, so the next tenant on a shared till inherited the
 * prior tenant's offline data (PROBLEMS.md 144/216). This mirrors the
 * explicit controllers' signOut(): revoke the server session, clear local
 * user state, then await the full eviction — all fail-closed. */
let forcedLogoutInFlight = null;

export function performForcedLogout() {
  if (forcedLogoutInFlight) return forcedLogoutInFlight;

  forcedLogoutInFlight = (async () => {
    let role = "";
    try {
      role = getUserDetailsInLocalStorage()?.role || "";
    } catch { /* storage unavailable — fall back to the non-superadmin endpoint */ }

    // Revoke the server session first (best effort). The HTTP call is routed
    // through a controller — the only layer allowed to use the shared client
    // under the api-layer gate. Dynamic import avoids a static cycle: the shared
    // client imports this module for its 401 path. The controller sets
    // `skipAuthRefresh` so the interceptor cannot re-enter this logout flow if
    // the sign-out itself returns 401, plus a short fail-closed timeout.
    try {
      const { revokeSession } = await import("../controllers/session.controller.js");
      await revokeSession(role);
    } catch (error) {
      console.warn("[logoutEviction] server sign-out failed:", error?.message || error);
    }

    try {
      clearUserDetailsInLocalStorage();
    } catch (error) {
      console.warn("[logoutEviction] clearing user storage failed:", error?.message || error);
    }
    try {
      Cookie.remove("restroprosaas__authenticated");
    } catch { /* cookie unavailable — nothing to clear */ }

    await evictOnLogout();
  })().finally(() => { forcedLogoutInFlight = null; });

  return forcedLogoutInFlight;
}
