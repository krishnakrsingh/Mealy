/**
 * Outbound URL safety.
 *
 * A tenant can configure the URL the server posts to (an integration
 * webhook, a Sheets Apps Script endpoint, a WhatsApp relay). Without a guard
 * that is a server-side request forgery (SSRF) primitive: a tenant admin
 * could make the API call the cloud metadata endpoint
 * (`169.254.169.254`), an internal service, or the loopback interface.
 *
 * `assertSafeOutboundUrl()` rejects anything that is not plain HTTP(S) and
 * anything that resolves to a private, loopback, link-local or otherwise
 * internal address.
 *
 * An on-premise installation that legitimately needs to reach a LAN endpoint
 * sets `RESTROPRO_ALLOW_PRIVATE_WEBHOOKS=true`.
 */

"use strict";

const dns = require("dns");
const net = require("net");

const { AppError } = require("./errors");

/** Is this IP address inside a network that must not be reachable? */
function isPrivateAddress(address) {
  const value = String(address || "").toLowerCase();

  if (net.isIPv4(value)) {
    const parts = value.split(".").map(Number);
    if (parts[0] === 0) return true; // "this network"
    if (parts[0] === 10) return true; // 10.0.0.0/8
    if (parts[0] === 127) return true; // loopback
    if (parts[0] === 169 && parts[1] === 254) return true; // link-local / cloud metadata
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true; // 172.16.0.0/12
    if (parts[0] === 192 && parts[1] === 168) return true; // 192.168.0.0/16
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true; // CGNAT 100.64/10
    if (parts[0] === 192 && parts[1] === 0 && parts[2] === 0) return true; // IETF protocol assignments
    if (parts[0] >= 224) return true; // multicast + reserved
    return false;
  }

  if (net.isIPv6(value)) {
    if (value === "::1" || value === "::") return true;
    if (value.startsWith("fe80")) return true; // link-local
    if (value.startsWith("fc") || value.startsWith("fd")) return true; // unique local
    if (value.startsWith("::ffff:")) return isPrivateAddress(value.slice(7));
    return false;
  }

  return false;
}

/** Is private-network access allowed by configuration? */
function privateWebhooksAllowed() {
  return (
    process.env.RESTROPRO_ALLOW_PRIVATE_WEBHOOKS === "true" ||
    process.env.RESTROPRO_ALLOW_PRIVATE_WEBHOOKS === "1"
  );
}

/**
 * Validate a URL the server is about to fetch on behalf of a tenant.
 *
 * @param {string} rawUrl
 * @param {{allowPrivate?: boolean, label?: string}} [options]
 * @returns {Promise<URL>} the parsed URL
 * @throws {AppError} 400 when the URL is not safe to fetch
 */
async function assertSafeOutboundUrl(rawUrl, options = {}) {
  const label = options.label || "URL";

  let url;
  try {
    url = new URL(String(rawUrl || ""));
  } catch (error) {
    throw AppError.badRequest("INVALID_OUTBOUND_URL", `The ${label} is not a valid URL.`);
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw AppError.badRequest(
      "INVALID_OUTBOUND_URL",
      `The ${label} must use http or https.`
    );
  }

  const allowPrivate =
    options.allowPrivate === undefined ? privateWebhooksAllowed() : !!options.allowPrivate;
  if (allowPrivate) return url;

  const host = url.hostname.replace(/^\[/, "").replace(/\]$/, "");

  if (net.isIP(host)) {
    if (isPrivateAddress(host)) {
      throw AppError.badRequest(
        "BLOCKED_OUTBOUND_URL",
        `The ${label} points at a private or internal address and cannot be used.`
      );
    }
    return url;
  }

  let records = [];
  try {
    records = await dns.promises.lookup(host, { all: true });
  } catch (error) {
    throw AppError.badRequest(
      "UNREACHABLE_OUTBOUND_HOST",
      `The ${label} host could not be resolved.`
    );
  }

  for (const record of records) {
    if (isPrivateAddress(record.address)) {
      throw AppError.badRequest(
        "BLOCKED_OUTBOUND_URL",
        `The ${label} resolves to a private or internal address and cannot be used.`
      );
    }
  }

  return url;
}

module.exports = { assertSafeOutboundUrl, isPrivateAddress, privateWebhooksAllowed };
