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

/** Private check for four IPv4 octets (numbers 0-255). */
function isPrivateIPv4Octets(o0, o1, o2, o3) {
  if (o0 === 0) return true; // "this network" 0.0.0.0/8
  if (o0 === 10) return true; // 10.0.0.0/8
  if (o0 === 127) return true; // loopback 127.0.0.0/8
  if (o0 === 169 && o1 === 254) return true; // link-local / cloud metadata
  if (o0 === 172 && o1 >= 16 && o1 <= 31) return true; // 172.16.0.0/12
  if (o0 === 192 && o1 === 168) return true; // 192.168.0.0/16
  if (o0 === 100 && o1 >= 64 && o1 <= 127) return true; // CGNAT 100.64/10
  if (o0 === 192 && o1 === 0 && o2 === 0) return true; // IETF protocol assignments
  if (o0 === 198 && (o1 === 18 || o1 === 19)) return true; // benchmarking 198.18.0.0/15
  if (o0 >= 224) return true; // multicast + reserved
  return false;
}

/**
 * Expand an IPv6 literal (any RFC 4291 form, including embedded dotted IPv4)
 * to its 16 address bytes. Returns null when the literal is malformed.
 */
function expandIPv6(value) {
  let addr = String(value || "").toLowerCase();
  const zoneIdx = addr.indexOf("%");
  if (zoneIdx !== -1) addr = addr.slice(0, zoneIdx);

  let embedded = null;
  if (addr.includes(".")) {
    const lastColon = addr.lastIndexOf(":");
    if (lastColon === -1) return null;
    const v4Part = addr.slice(lastColon + 1);
    if (!net.isIPv4(v4Part)) return null;
    const octets = v4Part.split(".").map(Number);
    embedded = [(octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]];
    addr = addr.slice(0, lastColon);
  }

  const doubleIdx = addr.indexOf("::");
  if (doubleIdx !== -1 && addr.indexOf("::", doubleIdx + 2) !== -1) return null;

  const left = doubleIdx === -1 ? addr : addr.slice(0, doubleIdx);
  const right = doubleIdx === -1 ? "" : addr.slice(doubleIdx + 2);
  const leftParts = left === "" ? [] : left.split(":");
  const rightParts = right === "" ? [] : right.split(":");
  for (const part of [...leftParts, ...rightParts]) {
    if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
  }

  let groups;
  if (doubleIdx !== -1) {
    const missing = 8 - (leftParts.length + rightParts.length + (embedded ? 2 : 0));
    if (missing < 1) return null;
    groups = [
      ...leftParts.map((part) => parseInt(part, 16)),
      ...Array(missing).fill(0),
      ...rightParts.map((part) => parseInt(part, 16)),
      ...(embedded || []),
    ];
  } else {
    groups = [...leftParts.map((part) => parseInt(part, 16)), ...(embedded || [])];
    if (groups.length !== 8) return null;
  }
  if (groups.length !== 8) return null;

  const bytes = [];
  for (const group of groups) {
    bytes.push((group >> 8) & 0xff, group & 0xff);
  }
  return bytes;
}

/** Private check for an IPv6 literal decoded to 16 bytes. */
function isPrivateIPv6Bytes(bytes) {
  const [b0, b1, b2, b3, b4, b5, b6, b7, b8, b9, b10, b11, b12, b13, b14, b15] = bytes;
  const first12Zero = bytes.slice(0, 12).every((byte) => byte === 0);

  if (b0 === 0xff) return true; // multicast ff00::/8 (incl. ff02::)
  if (b0 === 0xfe && (b1 & 0xc0) === 0x80) return true; // link-local fe80::/10
  if (b0 === 0xfe && (b1 & 0xc0) === 0xc0) return true; // site-local fec0::/10 (deprecated)
  if ((b0 & 0xfe) === 0xfc) return true; // unique local fc00::/7
  if (bytes.every((byte) => byte === 0)) return true; // :: unspecified
  if (first12Zero && bytes[12] === 0 && bytes[13] === 0 && bytes[14] === 0 && bytes[15] === 1) {
    return true; // ::1 loopback (any expanded form)
  }

  // IPv4-compatible ::/96 (deprecated): last 4 bytes embed an IPv4 address.
  if (first12Zero) {
    return isPrivateIPv4Octets(bytes[12], bytes[13], bytes[14], bytes[15]);
  }

  // IPv4-mapped ::ffff:0:0/96: covers ::ffff:127.0.0.1, ::ffff:7f00:1,
  // 0:0:0:0:0:ffff:a9fe:a9fe and URL-normalized hex forms.
  if (
    bytes.slice(0, 10).every((byte) => byte === 0) &&
    b10 === 0xff &&
    b11 === 0xff
  ) {
    return isPrivateIPv4Octets(b12, b13, b14, b15);
  }

  // NAT64 well-known 64:ff9b::/96: last 4 bytes embed an IPv4 address.
  if (b0 === 0x00 && b1 === 0x64 && b2 === 0xff && b3 === 0x9b && bytes.slice(4, 12).every((byte) => byte === 0)) {
    return isPrivateIPv4Octets(b12, b13, b14, b15);
  }
  // Any other 64:ff9b::/32 NAT64-style prefix: fail closed on private embed.
  if (b0 === 0x00 && b1 === 0x64 && b2 === 0xff && b3 === 0x9b) {
    return isPrivateIPv4Octets(b12, b13, b14, b15);
  }

  // 6to4 2002::/16: bytes 2-5 embed the IPv4 address.
  if (b0 === 0x20 && b1 === 0x02) {
    return isPrivateIPv4Octets(b2, b3, b4, b5);
  }

  // Teredo 2001:0000::/32: server IPv4 is bytes 4-7; client IPv4 is the
  // last 4 bytes XOR 0xffffffff. Either private -> private.
  if (b0 === 0x20 && b1 === 0x01 && b2 === 0x00 && b3 === 0x00) {
    if (isPrivateIPv4Octets(b4, b5, b6, b7)) return true;
    return isPrivateIPv4Octets(b12 ^ 0xff, b13 ^ 0xff, b14 ^ 0xff, b15 ^ 0xff);
  }

  return false;
}

/** Is this IP address inside a network that must not be reachable? */
function isPrivateAddress(address) {
  const value = String(address || "").toLowerCase().trim();

  if (net.isIPv4(value)) {
    const parts = value.split(".").map(Number);
    return isPrivateIPv4Octets(parts[0], parts[1], parts[2], parts[3]);
  }

  if (value.includes(":")) {
    const bytes = expandIPv6(value);
    if (!bytes) return true; // malformed IP-like value: fail closed
    return isPrivateIPv6Bytes(bytes);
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
 * Validate a host (IP literal or hostname) the server may connect to.
 *
 * Shared by HTTP(S) URLs and SMTP hosts so both paths get the same
 * DNS-rebinding-aware, fail-closed behaviour.
 *
 * @param {string} rawHost
 * @param {{allowPrivate?: boolean, label?: string}} [options]
 * @returns {Promise<string>} the cleaned host
 */
async function assertSafeOutboundHost(rawHost, options = {}) {
  const label = options.label || "host";
  const host = String(rawHost || "")
    .trim()
    .replace(/^\[/, "")
    .replace(/\]$/, "")
    .replace(/%.*$/, "")
    .replace(/\.$/, "");

  if (!host) {
    throw AppError.badRequest("INVALID_OUTBOUND_URL", `The ${label} is not a valid host.`);
  }

  const allowPrivate =
    options.allowPrivate === undefined ? privateWebhooksAllowed() : !!options.allowPrivate;
  if (allowPrivate) return host;

  if (net.isIP(host)) {
    if (isPrivateAddress(host)) {
      throw AppError.badRequest(
        "BLOCKED_OUTBOUND_URL",
        `The ${label} points at a private or internal address and cannot be used.`
      );
    }
    return host;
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

  return host;
}

/**
 * SMTP host alias — same guard as outbound hosts. SMTP ports and SMTP
 * hostnames must not point at internal addresses (SSRF via nodemailer);
 * this helper checks the host only, the caller keeps the tenant port.
 */
async function assertSafeSmtpHost(rawHost, options = {}) {
  return assertSafeOutboundHost(rawHost, { ...options, label: options.label || "SMTP host" });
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

  await assertSafeOutboundHost(url.hostname, {
    label,
    allowPrivate: options.allowPrivate,
  });

  return url;
}

module.exports = {
  assertSafeOutboundUrl,
  assertSafeOutboundHost,
  assertSafeSmtpHost,
  isPrivateAddress,
  privateWebhooksAllowed,
};
