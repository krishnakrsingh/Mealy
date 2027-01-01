/**
 * Canonical brand identity for the frontend SPA.
 * Single source of truth for display name, slug, storage keys, and support info.
 */

export const BRAND = Object.freeze({
  name: import.meta.env.VITE_BRAND_NAME || "Mealy",
  shortName: "Mealy",
  slug: "mealy",
  tagline: "Restaurant, Cafe, Hotel & Bar OS",
  storagePrefix: "mealy_",
  cachePrefix: "mealy-",
  terminalDbName: "mealy-terminal",
  authCookieName: "mealy__authenticated",
  supportEmail: import.meta.env.VITE_SUPPORT_EMAIL || "support@mealy.app",
  domain: import.meta.env.VITE_BRAND_DOMAIN || "https://mealy.app",
});
