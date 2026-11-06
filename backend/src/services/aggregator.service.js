/**
 * Aggregator integrations (Zomato, Swiggy, Uber Eats, Glovo, Deliveroo).
 *
 * A provider posts a signed webhook. The signature is
 *
 *     hex(HMAC_SHA256(secret, `${timestamp}.${rawBody}`))
 *
 * sent in the `x-webhook-signature` header, with the timestamp in
 * `x-webhook-timestamp`. The comparison is constant time and the timestamp
 * must be inside a freshness window, so a replayed capture is rejected.
 *
 * The ingestion is idempotent: the `external_order_id` of the provider can
 * only ever create one delivery order.
 *
 * When the aggregator supplies the goods (GST s.9(5)) the tax is payable by
 * the aggregator. The delivery order carries the flag and the
 * `order.operator_supply` event is published so the GST module can treat the
 * tax accordingly.
 */

const crypto = require("crypto");
const { query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");
const money = require("../utils/money");
const audit = require("./audit.service");
const events = require("./events.service");
const credentialCrypto = require("../utils/crypto");
const deliveryService = require("./delivery.service");

/** The supported providers. */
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
function encryptSecret(secret) {
  if (!secret) return null;
  try {
    return JSON.stringify(credentialCrypto.encrypt(String(secret)));
  } catch (error) {
    throw AppError.internal(
      "SECRET_ENCRYPTION_UNAVAILABLE",
      "The credential encryption key is not configured on this server"
    );
  }
}

/**
 * Decrypt a stored webhook secret.
 * @param {string} stored
 * @returns {string|null}
 */
function decryptSecret(stored) {
  if (!stored) return null;

  // Legacy plaintext secrets are returned untouched.
  if (!String(stored).startsWith("{")) return String(stored);

  try {
    const parsed = JSON.parse(stored);
    return credentialCrypto.decrypt(parsed);
  } catch (error) {
    return null;
  }
}

/* -------------------------------------------------------------------------- */
/* Integrations                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Normalise an integration row (the secret is never returned).
 * @param {object} row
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
async function listIntegrations(tenantId) {
  const rows = await query(
    `SELECT id, outlet_id, provider, display_name, operator_gstin, is_enabled, auto_accept,
            ip_allowlist, settings, webhook_secret, created_at, updated_at
       FROM aggregator_integrations
      WHERE tenant_id = ?
      ORDER BY provider ASC`,
    [tenantId]
  );
  return rows.map(decorateIntegration);
}

/**
 * @param {number} tenantId
 * @param {number} integrationId
 */
async function getIntegration(tenantId, integrationId) {
  const row = await queryOne(
    `SELECT id, outlet_id, provider, display_name, operator_gstin, is_enabled, auto_accept,
            ip_allowlist, settings, webhook_secret, created_at, updated_at
       FROM aggregator_integrations
      WHERE id = ? AND tenant_id = ?
      LIMIT 1`,
    [integrationId, tenantId]
  );
  if (!row) {
    throw AppError.notFound("AGGREGATOR_INTEGRATION_NOT_FOUND", "Integration not found");
  }
  return decorateIntegration(row);
}

/**
 * Create an integration.
 * @param {number} tenantId
 * @param {object} payload
 */
async function createIntegration(tenantId, payload = {}) {
  const provider = String(payload.provider || "").toLowerCase().trim();
  if (!PROVIDERS.includes(provider)) {
    throw AppError.badRequest("INVALID_PROVIDER", `Unknown aggregator: ${payload.provider}`);
  }

  const secret = payload.webhook_secret || generateSecret();

  const result = await query(
    `INSERT INTO aggregator_integrations
       (tenant_id, outlet_id, provider, display_name, webhook_secret, operator_gstin,
        is_enabled, auto_accept, ip_allowlist, settings)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       display_name = VALUES(display_name),
       webhook_secret = VALUES(webhook_secret),
       operator_gstin = VALUES(operator_gstin),
       is_enabled = VALUES(is_enabled),
       auto_accept = VALUES(auto_accept),
       ip_allowlist = VALUES(ip_allowlist),
       settings = VALUES(settings)`,
    [
      tenantId,
      payload.outlet_id ?? null,
      provider,
      payload.display_name || provider,
      encryptSecret(secret),
      payload.operator_gstin ?? null,
      payload.is_enabled === false ? 0 : 1,
      payload.auto_accept === false ? 0 : 1,
      payload.ip_allowlist ?? null,
      payload.settings ? JSON.stringify(payload.settings) : null,
    ]
  );

  events.emit("aggregator.integration_saved", {
    tenant_id: tenantId,
    provider,
  });
  await audit.record(
    {
      action: audit.ACTIONS.CREATE,
      entity: "aggregator_integration",
      entity_id: Number(result.insertId),
      summary: `Aggregator integration ${provider} saved`,
    },
    { tenant_id: tenantId }
  );

  const integration = await listIntegrations(tenantId);
  const saved = integration.find((entry) => entry.provider === provider);
  return { ...saved, webhook_secret: secret };
}

/**
 * Update an integration.
 * @param {number} tenantId
 * @param {number} integrationId
 * @param {object} payload
 */
async function updateIntegration(tenantId, integrationId, payload = {}) {
  const existing = await getIntegration(tenantId, integrationId);

  const sets = [];
  const params = [];

  const push = (column, value) => {
    sets.push(`${column} = ?`);
    params.push(value);
  };

  if (payload.display_name !== undefined) push("display_name", payload.display_name);
  if (payload.operator_gstin !== undefined) push("operator_gstin", payload.operator_gstin);
  if (payload.is_enabled !== undefined) push("is_enabled", payload.is_enabled ? 1 : 0);
  if (payload.auto_accept !== undefined) push("auto_accept", payload.auto_accept ? 1 : 0);
  if (payload.ip_allowlist !== undefined) push("ip_allowlist", payload.ip_allowlist);
  if (payload.outlet_id !== undefined) push("outlet_id", payload.outlet_id);
  if (payload.settings !== undefined) {
    push("settings", payload.settings ? JSON.stringify(payload.settings) : null);
  }
  if (payload.webhook_secret) {
    push("webhook_secret", encryptSecret(payload.webhook_secret));
  }

  if (sets.length) {
    await query(
      `UPDATE aggregator_integrations SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`,
      [...params, integrationId, tenantId]
    );
  }

  events.emit("aggregator.integration_saved", {
    tenant_id: tenantId,
    provider: existing.provider,
  });
  return getIntegration(tenantId, integrationId);
}

/**
 * Delete an integration.
 * @param {number} tenantId
 * @param {number} integrationId
 */
async function deleteIntegration(tenantId, integrationId) {
  const integration = await getIntegration(tenantId, integrationId);
  await query("DELETE FROM aggregator_integrations WHERE id = ? AND tenant_id = ?", [
    integrationId,
    tenantId,
  ]);
  events.emit("aggregator.integration_deleted", {
    tenant_id: tenantId,
    provider: integration.provider,
  });
  return { id: Number(integrationId), deleted: true };
}

/**
 * A fresh webhook secret.
 * @returns {string}
 */
function generateSecret() {
  return `whsec_${crypto.randomBytes(24).toString("hex")}`;
}

/**
 * The integrations that could receive a webhook of a provider.
 * @param {string} provider
 * @param {number|null} outletId
 */
async function findIntegrationCandidates(provider, outletId = null) {
  const where = ["provider = ?", "is_enabled = 1"];
  const params = [String(provider || "").toLowerCase()];

  if (outletId) {
    where.push("outlet_id = ?");
    params.push(Number(outletId));
  }

  return query(
    `SELECT id, tenant_id, outlet_id, provider, display_name, webhook_secret, operator_gstin,
            is_enabled, auto_accept, ip_allowlist, settings
       FROM aggregator_integrations
      WHERE ${where.join(" AND ")}`,
    params
  );
}

/**
 * Resolve the tenant of an outlet code.
 * @param {string} outletCode
 * @returns {Promise<{tenantId:number, outletId:number}|null>}
 */
async function resolveOutlet(outletCode) {
  const code = String(outletCode || "").trim();
  if (!code) return null;

  const row = await queryOne(
    "SELECT id, tenant_id FROM outlets WHERE code = ? AND is_active = 1 LIMIT 1",
    [code]
  );
  if (!row) return null;

  return { tenantId: Number(row.tenant_id), outletId: Number(row.id) };
}

/**
 * Resolve the tenant of a tenant id (used when the webhook URL carries it).
 * @param {*} tenantId
 */
async function resolveTenant(tenantId) {
  const id = Number(tenantId);
  if (!Number.isInteger(id) || id <= 0) return null;
  const row = await queryOne("SELECT id FROM tenants WHERE id = ? LIMIT 1", [id]);
  if (!row) return null;
  return { tenantId: id, outletId: null };
}

/**
 * Match the items of a provider payload with the menu of the tenant.
 * @param {number} tenantId
 * @param {Array<object>} items
 */
async function resolveMenuItems(tenantId, items = []) {
  if (!items.length) return [];

  const resolved = [];
  for (const item of items) {
    let menuItem = null;

    if (item.item_id) {
      menuItem = await queryOne(
        "SELECT id, price FROM menu_items WHERE tenant_id = ? AND id = ? LIMIT 1",
        [tenantId, Number(item.item_id)]
      );
    }

    if (!menuItem && item.title) {
      menuItem = await queryOne(
        `SELECT id, price FROM menu_items
          WHERE tenant_id = ? AND is_enabled = 1 AND LOWER(title) = LOWER(?)
          LIMIT 1`,
        [tenantId, String(item.title)]
      );
    }

    if (!menuItem) continue;

    resolved.push({
      item_id: Number(menuItem.id),
      variant_id: item.variant_id ?? null,
      quantity: Math.max(1, Number(item.quantity || 1)),
      price: Number(item.price || menuItem.price || 0),
      notes: item.notes ?? null,
      addons_ids: item.addons_ids || [],
    });
  }

  return resolved;
}

/**
 * Ingest a signed webhook of a provider.
 *
 * @param {object} input
 * @param {string} input.provider
 * @param {number|null} input.tenantId
 * @param {number|null} input.outletId
 * @param {string|string[]} input.rawBodies the exact bytes that were signed
 * @param {object} input.payload the parsed body
 * @param {string} input.signature
 * @param {string|number} input.timestamp
 * @param {string|null} input.ip
 * @param {number} [input.toleranceSeconds=300]
 * @returns {Promise<object>}
 */
async function ingestWebhook(input = {}) {
  const provider = String(input.provider || "").toLowerCase().trim();
  if (!PROVIDERS.includes(provider)) {
    throw AppError.badRequest("INVALID_PROVIDER", `Unknown aggregator: ${provider}`);
  }

  const candidates = await findIntegrationCandidates(provider, input.outletId ?? null);
  if (!candidates.length) {
    throw AppError.notFound("AGGREGATOR_NOT_CONFIGURED", "This aggregator is not configured");
  }

  const rawBodies = Array.isArray(input.rawBodies)
    ? input.rawBodies.filter((body) => typeof body === "string")
    : typeof input.rawBody === "string"
      ? [input.rawBody]
      : [""];

  let integration = null;
  let secret = null;
  let rejected = null;

  for (const candidate of candidates) {
    if (input.tenantId && Number(candidate.tenant_id) !== Number(input.tenantId)) continue;

    if (!isIpAllowed(input.ip, candidate.ip_allowlist)) {
      rejected = "IP_NOT_ALLOWED";
      continue;
    }

    const candidateSecret = decryptSecret(candidate.webhook_secret);

    for (const body of rawBodies) {
      const verdict = verifyWebhookSignature({
        secret: candidateSecret,
        timestamp: input.timestamp,
        body,
        signature: input.signature,
        toleranceSeconds: input.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS,
      });

      if (verdict.valid) {
        integration = candidate;
        secret = candidateSecret;
        break;
      }
      rejected = verdict.reason;
    }

    if (integration) break;
  }

  if (!integration) {
    throw AppError.unauthorized(
      rejected === "STALE_TIMESTAMP" ? "STALE_TIMESTAMP" : "INVALID_SIGNATURE",
      rejected === "STALE_TIMESTAMP"
        ? "The webhook timestamp is outside the accepted window"
        : "The webhook signature is not valid"
    );
  }

  const tenantId = Number(integration.tenant_id);
  const normalised = normalizeAggregatorPayload(input.payload);

  if (!normalised.externalOrderId) {
    throw AppError.badRequest("EXTERNAL_ORDER_ID_REQUIRED", "The payload has no order id");
  }

  // Idempotency: the provider order id may only create one delivery order.
  const existing = await queryOne(
    `SELECT id, order_id, status, public_token FROM delivery_orders
      WHERE tenant_id = ? AND channel = 'aggregator' AND external_order_id = ?
      LIMIT 1`,
    [tenantId, normalised.externalOrderId]
  );

  if (existing) {
    await recordWebhookEvent({
      tenantId,
      integrationId: Number(integration.id),
      provider,
      externalOrderId: normalised.externalOrderId,
      eventId: normalised.eventId,
      payload: input.payload,
      status: "duplicate",
      deliveryOrderId: Number(existing.id),
      orderId: existing.order_id === null ? null : Number(existing.order_id),
    });

    return {
      replayed: true,
      delivery_order_id: Number(existing.id),
      order_id: existing.order_id === null ? null : Number(existing.order_id),
      status: existing.status,
    };
  }

  const items = await resolveMenuItems(tenantId, normalised.items);
  if (normalised.items.length && !items.length) {
    throw AppError.unprocessable(
      "ITEMS_NOT_IN_MENU",
      "None of the dishes of the order exist in the menu"
    );
  }

  const created = await deliveryService.createDeliveryOrder(tenantId, {
    channel: "aggregator",
    aggregator: provider,
    external_order_id: normalised.externalOrderId,
    customer_name: normalised.customer.name,
    customer_phone: normalised.customer.phone,
    address_line1: normalised.customer.address_line1,
    address_line2: normalised.customer.address_line2,
    city: normalised.customer.city,
    pincode: normalised.customer.pincode,
    latitude: normalised.customer.latitude,
    longitude: normalised.customer.longitude,
    items,
    order_amount_minor: normalised.totalAmountMinor ?? 0,
    outlet_id: integration.outlet_id ?? null,
    notes: normalised.notes,
    is_operator_supply: normalised.isOperatorSupply,
    operator_gstin: normalised.operatorGstin || integration.operator_gstin || null,
    tax_payable_by: normalised.isOperatorSupply ? "aggregator" : "restaurant",
    actor: `aggregator:${provider}`,
  });

  await recordWebhookEvent({
    tenantId,
    integrationId: Number(integration.id),
    provider,
    externalOrderId: normalised.externalOrderId,
    eventId: normalised.eventId,
    payload: input.payload,
    status: "accepted",
    deliveryOrderId: created.id,
    orderId: created.order_id,
  });

  if (normalised.isOperatorSupply) {
    // s.9(5): the aggregator supplies the goods, the tax is payable by it.
    events.emit("order.operator_supply", {
      tenant_id: tenantId,
      order_id: created.order_id,
      delivery_order_id: created.id,
      provider,
      operator_gstin: normalised.operatorGstin || integration.operator_gstin || null,
      tax_payable_by: "aggregator",
    });
  }

  events.emit("aggregator.order_ingested", {
    tenant_id: tenantId,
    provider,
    delivery_order_id: created.id,
    order_id: created.order_id,
    external_order_id: normalised.externalOrderId,
  });

  await audit.record(
    {
      action: audit.ACTIONS.CREATE,
      entity: "delivery_order",
      entity_id: created.id,
      summary: `Aggregator order ${normalised.externalOrderId} ingested`,
      meta: { provider, operator_supply: normalised.isOperatorSupply },
    },
    { tenant_id: tenantId }
  );

  return {
    replayed: false,
    delivery_order_id: created.id,
    order_id: created.order_id,
    status: created.status,
    delivery_fee_minor: created.delivery_fee_minor,
    tax_payable_by: created.tax_payable_by,
  };
}

/**
 * Write the webhook ledger entry.
 * @param {object} entry
 */
async function recordWebhookEvent(entry) {
  try {
    await query(
      `INSERT INTO aggregator_webhook_events
         (tenant_id, integration_id, provider, external_order_id, event_id, payload_hash,
          status, delivery_order_id, order_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE status = VALUES(status)`,
      [
        entry.tenantId,
        entry.integrationId ?? null,
        entry.provider,
        entry.externalOrderId ?? null,
        entry.eventId ?? null,
        crypto
          .createHash("sha256")
          .update(JSON.stringify(entry.payload ?? {}))
          .digest("hex"),
        entry.status || "received",
        entry.deliveryOrderId ?? null,
        entry.orderId ?? null,
      ]
    );
  } catch (error) {
    console.error("[aggregator] could not record the webhook event:", error.message);
  }
}

/**
 * The webhook ledger of a tenant.
 * @param {number} tenantId
 * @param {{provider?:string, limit?:number}} [filters]
 */
async function listWebhookEvents(tenantId, filters = {}) {
  const where = ["tenant_id = ?"];
  const params = [tenantId];

  if (filters.provider) {
    where.push("provider = ?");
    params.push(String(filters.provider).toLowerCase());
  }

  const limit = Math.min(200, Math.max(1, Number(filters.limit || 50)));

  return query(
    `SELECT id, integration_id, provider, external_order_id, event_id, status,
            delivery_order_id, order_id, error_message, received_at
       FROM aggregator_webhook_events
      WHERE ${where.join(" AND ")}
      ORDER BY id DESC
      LIMIT ${limit}`,
    params
  );
}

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
  encryptSecret,
  decryptSecret,
  generateSecret,
  listIntegrations,
  getIntegration,
  createIntegration,
  updateIntegration,
  deleteIntegration,
  findIntegrationCandidates,
  resolveOutlet,
  resolveTenant,
  resolveMenuItems,
  ingestWebhook,
  recordWebhookEvent,
  listWebhookEvents,
};
