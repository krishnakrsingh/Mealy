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

const { query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");
const audit = require("./audit.service");
const events = require("./events.service");
const credentialCrypto = require("../utils/crypto");
const deliveryService = require("./delivery.service");
const {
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
} = require("./aggregator/pure");

/* Aggregator pure webhook / payload helpers moved to ./aggregator/pure.js (facade split). */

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

/* Aggregator pure row helpers moved to ./aggregator/pure.js (facade split). */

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

/* Aggregator pure secret generator moved to ./aggregator/pure.js (facade split). */

/**
 * Find enabled integrations of a provider for a single tenant (and optionally
 * a single outlet). These rows include the encrypted webhook secret, GSTIN and
 * settings, so the lookup MUST be scoped in SQL. A post-fetch tenant filter is
 * not enough — it would still pull every tenant's secret material into the
 * process. Fail closed when neither scope is supplied.
 *
 * @param {string} provider
 * @param {number|null} [outletId]
 * @param {number|null} [tenantId]
 */
async function findIntegrationCandidates(provider, outletId = null, tenantId = null) {
  if (!tenantId && !outletId) {
    throw AppError.badRequest(
      "AGGREGATOR_SCOPE_REQUIRED",
      "A tenant or outlet is required to resolve an aggregator integration"
    );
  }

  const where = ["provider = ?", "is_enabled = 1"];
  const params = [String(provider || "").toLowerCase()];

  // Scope in the query itself; never rely on the caller to filter rows.
  if (tenantId) {
    where.push("tenant_id = ?");
    params.push(Number(tenantId));
  }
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

  const candidates = await findIntegrationCandidates(
    provider,
    input.outletId ?? null,
    input.tenantId ?? null
  );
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
