/**
 * Pure aggregator helpers (no DB access).
 * Extracted from ../aggregator.service.js (facade): the webhook signature /
 * freshness / IP allow-list rules and the payload normaliser stay
 * unit-testable without MySQL. Secret encryption stays in the facade (it
 * needs the server credential key); the export surface stays identical.
 */
const crypto = require("crypto");
const money = require("../../utils/money");

const PROVIDERS = ["zomato", "swiggy", "uber_eats", "glovo", "deliveroo"];

/** The default freshness window of a webhook signature: 5 minutes. */
const DEFAULT_TOLERANCE_SECONDS = 300;

/**
 * The signature of a webhook payload.
 * @param {{secret:string, timestamp:string|number, body:string}} input
 * @returns {string} hex digest
 */
function computeWebhookSignature({ secret, timestamp, body }) {
  const payload = `${timestamp}.${body === undefined || body === null ? "" : body}`;
  return crypto.createHmac("sha256", String(secret || "")).update(payload, "utf8").digest("hex");
}

/**
 * Is the timestamp inside the freshness window?
 * @param {string|number} timestamp seconds (or milliseconds)
 * @param {number} [toleranceSeconds=300]
 * @param {number} [nowMs=Date.now()]
 * @returns {boolean}
 */
function isTimestampFresh(timestamp, toleranceSeconds = DEFAULT_TOLERANCE_SECONDS, nowMs = Date.now()) {
  const value = Number(timestamp);
  if (!Number.isFinite(value) || value <= 0) return false;

  // Milliseconds are accepted as well.
  const seconds = value > 1e11 ? value / 1000 : value;
  const difference = Math.abs(nowMs / 1000 - seconds);

  return difference <= toleranceSeconds;
}

/**
 * Verify the signature of a webhook payload.
 *
 * @param {object} input
 * @param {string} input.secret
 * @param {string|number} input.timestamp
 * @param {string} input.body the raw request body
 * @param {string} input.signature
 * @param {number} [input.toleranceSeconds=300]
 * @param {number} [input.nowMs=Date.now()]
 * @returns {{valid:boolean, reason:string|null}}
 */
function verifyWebhookSignature({
  secret,
  timestamp,
  body,
  signature,
  toleranceSeconds = DEFAULT_TOLERANCE_SECONDS,
  nowMs = Date.now(),
} = {}) {
  if (!secret) return { valid: false, reason: "NO_SECRET" };
  if (!signature) return { valid: false, reason: "NO_SIGNATURE" };

  if (!isTimestampFresh(timestamp, toleranceSeconds, nowMs)) {
    return { valid: false, reason: "STALE_TIMESTAMP" };
  }

  const expected = computeWebhookSignature({ secret, timestamp, body });
  const provided = String(signature).trim().replace(/^sha256=/i, "");

  const expectedBuffer = Buffer.from(expected, "utf8");
  const providedBuffer = Buffer.from(provided, "utf8");

  if (
    expectedBuffer.length !== providedBuffer.length ||
    !crypto.timingSafeEqual(expectedBuffer, providedBuffer)
  ) {
    return { valid: false, reason: "SIGNATURE_MISMATCH" };
  }

  return { valid: true, reason: null };
}

/**
 * Parse an allow list into its entries.
 * @param {string|string[]|null} allowlist
 * @returns {string[]}
 */
function parseAllowlist(allowlist) {
  if (!allowlist) return [];
  if (Array.isArray(allowlist)) return allowlist.map((entry) => String(entry).trim()).filter(Boolean);

  const raw = String(allowlist).trim();
  if (!raw) return [];

  if (raw.startsWith("[")) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((entry) => String(entry).trim()).filter(Boolean);
      }
    } catch (error) {
      /* fall through to the plain text parsing */
    }
  }

  return raw
    .split(/[\s,;]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/**
 * Convert an IPv4 address into a 32 bit integer.
 * @param {string} ip
 * @returns {number|null}
 */
function ipv4ToInt(ip) {
  const parts = String(ip || "").split(".");
  if (parts.length !== 4) return null;

  let value = 0;
  for (const part of parts) {
    const octet = Number(part);
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) return null;
    value = value * 256 + octet;
  }
  return value >>> 0;
}

/**
 * Is an IP address allowed?
 *
 * An empty allow list means "no restriction".
 *
 * @param {string} ip
 * @param {string|string[]|null} allowlist
 * @returns {boolean}
 */
function isIpAllowed(ip, allowlist) {
  const entries = parseAllowlist(allowlist);
  if (!entries.length) return true;

  const address = String(ip || "").trim();
  if (!address) return false;

  for (const entry of entries) {
    if (entry === address) return true;
    if (entry.includes("/")) {
      const [network, prefixRaw] = entry.split("/");
      const prefix = Number(prefixRaw);
      if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) continue;

      const networkInt = ipv4ToInt(network);
      const addressInt = ipv4ToInt(address);
      if (networkInt === null || addressInt === null) continue;

      const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
      if ((networkInt & mask) >>> 0 === (addressInt & mask) >>> 0) return true;
    }
  }

  return false;
}

/**
 * Read the external order id of a provider payload.
 * @param {object} payload
 * @returns {string|null}
 */
function extractExternalOrderId(payload = {}) {
  const sources = [payload, payload.data, payload.order, payload.order_details].filter(
    (entry) => entry && typeof entry === "object"
  );

  const keys = [
    "external_order_id",
    "externalOrderId",
    "external_id",
    "order_id",
    "orderId",
    "reference_id",
    "id",
  ];

  for (const source of sources) {
    for (const key of keys) {
      const value = source[key];
      if (value !== undefined && value !== null && String(value).trim()) {
        return String(value).trim();
      }
    }
  }

  return null;
}

/**
 * Read the event id of a provider payload.
 * @param {object} payload
 * @returns {string|null}
 */
function extractEventId(payload = {}) {
  const sources = [payload, payload.data].filter((entry) => entry && typeof entry === "object");
  const keys = ["event_id", "eventId", "webhook_id", "idempotency_key", "id"];

  for (const source of sources) {
    for (const key of keys) {
      const value = source[key];
      if (value !== undefined && value !== null && String(value).trim() && key !== "id") {
        return String(value).trim();
      }
    }
  }

  return extractExternalOrderId(payload);
}

/**
 * Normalise a provider payload.
 * @param {object} payload
 * @returns {object}
 */
function normalizeAggregatorPayload(payload = {}) {
  const source = payload.data || payload.order || payload.order_details || payload;
  const customer = source.customer || source.customer_info || source.cust || {};

  const address = customer.address || source.address || {};

  const items = Array.isArray(source.items || source.order_items)
    ? source.items || source.order_items
    : [];

  const normalisedItems = items
    .map((item) => ({
      item_id: item.item_id ?? item.menu_item_id ?? item.id ?? null,
      title: item.title || item.name || item.dish_name || null,
      variant_id: item.variant_id ?? null,
      quantity: Number(item.quantity ?? item.qty ?? item.count ?? 1),
      price: Number(item.price ?? item.unit_price ?? item.amount ?? 0),
      notes: item.notes || item.special_instructions || null,
      addons_ids: Array.isArray(item.addons_ids) ? item.addons_ids : [],
    }))
    .filter((item) => item.item_id || item.title);

  const totalMajor =
    source.total ?? source.order_total ?? source.amount ?? source.subtotal ?? null;

  return {
    externalOrderId: extractExternalOrderId(payload),
    eventId: extractEventId(payload),
    customer: {
      name:
        customer.name ||
        customer.customer_name ||
        source.customer_name ||
        source.name ||
        "Guest",
      phone:
        customer.phone ||
        customer.mobile ||
        source.customer_phone ||
        source.phone ||
        "",
      address_line1:
        address.address_line1 || address.address || address.line1 || source.address_line1 || null,
      address_line2: address.address_line2 || address.line2 || source.address_line2 || null,
      city: address.city || source.city || null,
      pincode: address.pincode || address.zipcode || source.pincode || null,
      latitude:
        address.latitude ?? address.lat ?? source.latitude ?? source.lat ?? null,
      longitude:
        address.longitude ?? address.lng ?? source.longitude ?? source.lng ?? null,
    },
    items: normalisedItems,
    totalAmountMinor:
      totalMajor === null || totalMajor === undefined ? null : money.toMinor(totalMajor),
    isOperatorSupply: Boolean(
      source.is_operator_supply ??
        source.operator_supply ??
        source.supply_by_aggregator ??
        payload.is_operator_supply ??
        false
    ),
    operatorGstin:
      source.operator_gstin ??
      source.supplier_gstin ??
      payload.operator_gstin ??
      null,
    notes: source.notes || source.special_instructions || null,
  };
}

/**
 * Encrypt a webhook secret for storage.
 * @param {string} secret
 * @returns {string}
 */
function decorateIntegration(row) {
  if (!row) return row;
  const settings = typeof row.settings === "string" ? safeJson(row.settings) : row.settings;
  return {
    ...row,
    id: Number(row.id),
    outlet_id: row.outlet_id === null ? null : Number(row.outlet_id),
    is_enabled: Number(row.is_enabled ?? 0),
    auto_accept: Number(row.auto_accept ?? 1),
    has_secret: Boolean(row.webhook_secret),
    settings: settings ?? null,
    ip_allowlist: row.ip_allowlist ?? null,
  };
}

/**
 * Parse a JSON column without throwing.
 * @param {string} raw
 */
function safeJson(raw) {
  try {
    return JSON.parse(raw);
  } catch (error) {
    return null;
  }
}

/**
 * List the integrations of a tenant.
 * @param {number} tenantId
 */
function generateSecret() {
  return `whsec_${crypto.randomBytes(24).toString("hex")}`;
}

/**
 * The integrations that could receive a webhook of a provider.
 * @param {string} provider
 * @param {number|null} outletId
 */

module.exports = {
  PROVIDERS,
  DEFAULT_TOLERANCE_SECONDS,
  computeWebhookSignature,
  isTimestampFresh,
  verifyWebhookSignature,
  parseAllowlist,
  ipv4ToInt,
  isIpAllowed,
  extractExternalOrderId,
  extractEventId,
  normalizeAggregatorPayload,
  decorateIntegration,
  safeJson,
  generateSecret,
};
