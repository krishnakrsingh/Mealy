import { disconnectSocket } from "./socket";

/**
 * M2: evict PWA cache entries and drop the live socket when the user signs
 * out, so the next tenant on a shared terminal never sees the previous
 * tenant's cached dashboard/master data.
 *
 * Cache names starting with `restropro-` are the Workbox caches defined in
 * vite.config.js (restropro-api, restropro-api-dashboard,
 * restropro-master-data, ...). The app shell / service worker itself is
 * left untouched so offline shell still works.
 */
export async function evictOnLogout() {
  disconnectSocket();
  if (typeof window === "undefined" || !("caches" in window)) return;
  try {
    const names = await window.caches.keys();
    await Promise.all(
      names
        .filter((name) => name.startsWith("restropro-"))
        .map((name) => window.caches.delete(name))
    );
  } catch {
    // Cache eviction is best-effort: never block the sign-out flow.
  }
}
