/**
 * Canonical brand identity for the backend API.
 * Single source of truth for display name, slug, env prefix, and defaults.
 */

"use strict";

const BRAND = Object.freeze({
  name: process.env.BRAND_NAME || "Mealy",
  shortName: "Mealy",
  slug: "mealy",
  tagline: "Restaurant, Cafe, Hotel & Bar OS",
  apiServiceName: "mealy-api",
  apiDisplayName: "Mealy API",
  defaultFromName: process.env.MAIL_FROM_NAME || "Mealy",
  supportEmail: process.env.SUPPORT_EMAIL || "support@mealy.app",
  domain: process.env.BRAND_DOMAIN || "https://mealy.app",
});

module.exports = { BRAND };
