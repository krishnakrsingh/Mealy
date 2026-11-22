/**
 * Marketplace integrations â€” the OUTBOUND side (B12, backlog 8.6).
 *
 * A2/A7 built the inbound webhook ingest of the aggregators
 * (`aggregator.service.js`). This module is the reverse direction: RestroPro
 * pushes the catalogue, accepts/rejects the platform's orders and reports the
 * order status back to the platform.
 *
 * HONESTY CONTRACT
 * ----------------
 * A provider API cannot be called without credentials. Every adapter answers
 * `NOT_CONFIGURED` when the integration has no outbound credentials â€” never a
 * fabricated success. A failed call is logged in `marketplace_outbound_events`
 * and retried by the scheduler (`marketplace.outbound.retry`) with a bounded
 * retry budget (`marketplace_outbound_queue.max_attempts`).
 *
 * Credentials live in `aggregator_integrations.settings` under the `outbound`
 * key (per tenant, per provider):
 *
 *     settings.outbound = {
 *       base_url:  "https://â€¦",     // the provider endpoint of this partner
 *       api_key:   "â€¦",             // partner key / client id / user
 *       api_secret:"â€¦",             // secret â€” stored ENCRYPTED (utils/crypto)
 *       timeout_ms: 8000
 *     }
 *
 * The signing scheme of every provider is documented in its adapter file
 * (`src/services/marketplace.<provider>.service.js`).
 */

const crypto = require("crypto");
const { query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");
const credentialCrypto = require("../utils/crypto");
const { assertSafeOutboundUrl } = require("../utils/urlSafety");
const events = require("./events.service");
const scheduler = require("../jobs/scheduler");
const deliveryService = require("./delivery.service");

/* Pure constants — extracted to marketplace/pure.js (httpRequest fetch logic stays below with its SSRF guard) */
const { PROVIDERS, EVENT_TYPES, RETRY, RETRY_JOB_NAME, RETRY_JOB_INTERVAL_MS, ADAPTER_FILES, parseSettings, decideRetry, notConfigured } = require("./marketplace/pure");

/* -------------------------------------------------------------------------- */
/* Adapters                                                                    */
/* -------------------------------------------------------------------------- */

const adapters = new Map();

/**
 * The adapter of a provider.
 * @param {string} provider
 * @returns {object}
 */
function getAdapter(provider) {
  const key = String(provider || "").toLowerCase().trim();
  if (adapters.has(key)) return adapters.get(key);

  const file = ADAPTER_FILES[key];
  if (!file) {
    throw AppError.badRequest("INVALID_PROVIDER", `Unknown marketplace: ${provider}`);
  }
  // eslint-disable-next-line global-require, import/no-dynamic-require
  const adapter = require(file);
  adapters.set(key, adapter);
  return adapter;
}

/* -------------------------------------------------------------------------- */
/* Credentials                                                                 */
/* -------------------------------------------------------------------------- */

/* parseSettings is pure — in marketplace/pure.js */

/**
 * Read (and decrypt) the outbound credentials of an integration row.
 * @param {object} row an `aggregator_integrations` row
 * @returns {{base_url:string, api_key:string, api_secret:string, timeout_ms:number}|null}
 */
function readOutboundCredentials(row) {
  const settings = parseSettings(row?.settings);
  const outbound = settings.outbound || {};
  const baseUrl = String(outbound.base_url || "").trim();
  const apiKey = String(outbound.api_key || "").trim();
  if (!baseUrl || !apiKey) return null;

  let secret = "";
  if (outbound.api_secret_encrypted) {
    try {
      const parsed = JSON.parse(outbound.api_secret_encrypted);
      secret = credentialCrypto.decrypt(parsed) || "";
    } catch (error) {
      secret = "";
    }
  } else if (outbound.api_secret) {
    // Legacy: stored in clear text inside the settings JSON.
    secret = String(outbound.api_secret);
  }

  return {
    base_url: baseUrl.replace(/\/+$/, ""),
    api_key: apiKey,
    api_secret: secret,
    timeout_ms: Number(outbound.timeout_ms) > 0 ? Number(outbound.timeout_ms) : 8000,
  };
}

/**
 * Store the outbound credentials of an integration (the secret is encrypted).
 * @param {number} tenantId
 * @param {number} integrationId
 * @param {{base_url:string, api_key:string, api_secret?:string, timeout_ms?:number}} credentials
 */
async function saveOutboundCredentials(tenantId, integrationId, credentials = {}) {
  const integration = await queryOne(
    "SELECT id, settings FROM aggregator_integrations WHERE id = ? AND tenant_id = ? LIMIT 1",
    [Number(integrationId), Number(tenantId)]
  );
  if (!integration) {
    throw AppError.notFound("AGGREGATOR_INTEGRATION_NOT_FOUND", "Integration not found");
  }

  const settings = parseSettings(integration.settings);
  const next = {
    ...(settings.outbound || {}),
    base_url: String(credentials.base_url || "").trim(),
    api_key: String(credentials.api_key || "").trim(),
    timeout_ms: Number(credentials.timeout_ms) > 0 ? Number(credentials.timeout_ms) : 8000,
  };
  if (credentials.api_secret) {
    next.api_secret_encrypted = JSON.stringify(credentialCrypto.encrypt(String(credentials.api_secret)));
    delete next.api_secret;
  }

  settings.outbound = next;
  await query("UPDATE aggregator_integrations SET settings = ? WHERE id = ? AND tenant_id = ?", [
    JSON.stringify(settings),
    Number(integrationId),
    Number(tenantId),
  ]);
  return { saved: true };
}

/* -------------------------------------------------------------------------- */
/* HTTP                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Perform an authenticated request against a provider.
 *
 * The caller is expected to have verified the credentials â€” this helper only
 * speaks HTTP (timeout, status, JSON body).
 *
 * @param {object} input
 * @param {string} input.url
 * @param {{method?:string, headers?:object, body?:object|string, timeoutMs?:number}} [input.options]
 * @returns {Promise<{ok:boolean, status:number, body:*}>}
 */
async function httpRequest({ url, options = {} }) {
  const method = String(options.method || "GET").toUpperCase();
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 8000;
  // Tenant-configured provider base_url — fail closed on private/internal
  // addresses (SSRF) before issuing the outbound request.
  const target = await assertSafeOutboundUrl(url, { label: "provider URL" });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(target.toString(), {
      method,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...(options.headers || {}),
      },
      body: options.body === undefined ? undefined
        : typeof options.body === "string" ? options.body
        : JSON.stringify(options.body),
      signal: controller.signal,
      // Do not follow redirects to internal addresses (SSRF bypass).
      redirect: "manual",
    });

    if (response.status >= 300 && response.status < 400) {
      return { ok: false, status: response.status, body: null, error: "REDIRECT_BLOCKED" };
    }

    let body = null;
    const text = await response.text();
    if (text) {
      try {
        body = JSON.parse(text);
      } catch (error) {
        body = text.slice(0, 500);
      }
    }
    return { ok: response.ok, status: response.status, body };
  } catch (error) {
    if (error.name === "AbortError") {
      return { ok: false, status: 0, body: null, error: "TIMEOUT" };
    }
    return { ok: false, status: 0, body: null, error: String(error.message || "NETWORK_ERROR") };
  } finally {
    clearTimeout(timer);
  }
}

/* -------------------------------------------------------------------------- */
/* Event log + queue                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Write an outbound event to the per-provider log.
 * @param {object} entry
 */
async function recordEvent(entry) {
  try {
    const result = await query(
      `INSERT INTO marketplace_outbound_events
         (tenant_id, integration_id, provider, event_type, status, http_status,
          request_summary, response_summary, error_message, delivery_order_id, external_order_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        entry.tenantId ?? null,
        entry.integrationId ?? null,
        entry.provider,
        entry.eventType,
        entry.status || "ok",
        entry.httpStatus ?? null,
        entry.requestSummary ? String(entry.requestSummary).slice(0, 500) : null,
        entry.responseSummary ? String(entry.responseSummary).slice(0, 1000) : null,
        entry.errorMessage ? String(entry.errorMessage).slice(0, 500) : null,
        entry.deliveryOrderId ?? null,
        entry.externalOrderId ?? null,
      ]
    );
    return Number(result.insertId);
  } catch (error) {
    console.error("[marketplace] could not record the outbound event:", error.message);
    return null;
  }
}

/**
 * The outbound event log of a tenant.
 * @param {number} tenantId
 * @param {{provider?:string, integration_id?:number, limit?:number}} [filters]
 */
async function listEvents(tenantId, filters = {}) {
  const where = ["tenant_id = ?"];
  const params = [Number(tenantId)];
  if (filters.provider) {
    where.push("provider = ?");
    params.push(String(filters.provider).toLowerCase());
  }
  if (filters.integration_id) {
    where.push("integration_id = ?");
    params.push(Number(filters.integration_id));
  }
  const take = Math.floor(Math.min(200, Math.max(1, Number(filters.limit || 50))));
  return query(
    `SELECT * FROM marketplace_outbound_events
      WHERE ${where.join(" AND ")}
      ORDER BY id DESC
      LIMIT ${take}`,
    params
  );
}

/**
 * Enqueue a failed call for the bounded retry.
 * @param {object} entry
 */
async function enqueueRetry(entry) {
  try {
    const idemKey = entry.idempotencyKey || buildIdempotencyKey(
      entry.tenantId, entry.integrationId, entry.eventType, entry.payload
    );
    const storedPayload = { ...(entry.payload || {}), [IDEM_FIELD]: idemKey };
    await query(
      `INSERT INTO marketplace_outbound_queue
         (tenant_id, integration_id, provider, event_type, payload, status,
          attempts, max_attempts, next_attempt_at, last_error)
       VALUES (?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?)`,
      [
        entry.tenantId,
        entry.integrationId,
        entry.provider,
        entry.eventType,
        JSON.stringify(storedPayload),
        RETRY.MAX_ATTEMPTS,
        new Date(Date.now() + RETRY.BACKOFF_MS[0]),
        entry.errorMessage ? String(entry.errorMessage).slice(0, 500) : null,
      ]
    );
  } catch (error) {
    console.error("[marketplace] could not enqueue the retry:", error.message);
  }
}

/* decideRetry is pure — in marketplace/pure.js */

/**
 * Internal field used to persist the idempotency key on a queue row (the queue
 * table has no dedicated column, so it lives inside the JSON payload).
 */
const IDEM_FIELD = "__marketplace_idempotency_key";

/**
 * Deterministic provider idempotency key for one logical outbound call.
 * The same key is produced by the immediate call and by every retry of the
 * same queue row, so a timed-out call that is retried cannot cause a second
 * provider-side write when the provider honours the header.
 * @param {number} tenantId
 * @param {number} integrationId
 * @param {string} eventType
 * @param {object} payload
 * @returns {string} 64-hex SHA-256 digest
 */
function buildIdempotencyKey(tenantId, integrationId, eventType, payload) {
  let stable;
  try {
    stable = JSON.stringify(payload || {});
  } catch (error) {
    stable = "";
  }
  return crypto
    .createHash("sha256")
    .update(`${Number(tenantId)}|${Number(integrationId)}|${String(eventType)}|${stable}`)
    .digest("hex");
}

/**
 * The retry job: run every due queue entry once.
 * @returns {Promise<{processed:number, done:number, dead:number, failed:number}>}
 */
async function runOutboundRetryJob() {
  // Fetch the full rows once — no per-row re-fetch of the queue (P044-05).
  const due = await query(
    `SELECT * FROM marketplace_outbound_queue
      WHERE status = 'pending' AND next_attempt_at <= NOW()
      ORDER BY id ASC
      LIMIT 25`
  );

  const summary = { processed: 0, done: 0, dead: 0, failed: 0 };
  if (!due.length) return summary;

  // Atomic claim (P033-08): the conditional UPDATE succeeds for exactly one
  // worker. Pushing next_attempt_at into the future makes every other worker's
  // due-check skip the row until the claim window expires, so a crashed worker
  // self-heals without needing a locked_at column / processing status.
  const claimSeconds = Math.max(60, Math.ceil(RETRY_JOB_INTERVAL_MS / 1000));
  const claimed = [];
  for (const row of due) {
    // eslint-disable-next-line no-await-in-loop
    const result = await query(
      `UPDATE marketplace_outbound_queue
          SET next_attempt_at = DATE_ADD(NOW(), INTERVAL ? SECOND)
        WHERE id = ? AND status = 'pending' AND next_attempt_at <= NOW()`,
      [claimSeconds, Number(row.id)]
    );
    if (result && Number(result.affectedRows) > 0) claimed.push(row);
  }

  // Batch-load the integrations of every claimed row (P044-05): one query per
  // tenant with `id IN (...)` instead of one query per queue row.
  const idsByTenant = new Map();
  for (const job of claimed) {
    const tenantId = Number(job.tenant_id);
    if (!idsByTenant.has(tenantId)) idsByTenant.set(tenantId, []);
    idsByTenant.get(tenantId).push(Number(job.integration_id));
  }
  const integrations = new Map();
  for (const [tenantId, rawIds] of idsByTenant) {
    const ids = [...new Set(rawIds)].filter((n) => Number.isInteger(n) && n > 0);
    if (!ids.length) continue;
    // eslint-disable-next-line no-await-in-loop
    const rows = await query(
      `SELECT * FROM aggregator_integrations
        WHERE tenant_id = ? AND id IN (${ids.map(() => "?").join(",")})`,
      [tenantId, ...ids]
    );
    for (const integration of rows) integrations.set(`${tenantId}:${integration.id}`, integration);
  }

  for (const job of claimed) {
    summary.processed += 1;
    const tenantId = Number(job.tenant_id);
    const integration = integrations.get(`${tenantId}:${Number(job.integration_id)}`);
    if (!integration) {
      await query(
        "UPDATE marketplace_outbound_queue SET status = 'dead', last_error = 'integration deleted' WHERE id = ? AND tenant_id = ?",
        [Number(job.id), tenantId]
      );
      summary.dead += 1;
      continue;
    }

    let payload = {};
    try {
      payload = typeof job.payload === "string" ? JSON.parse(job.payload) : job.payload || {};
    } catch (error) {
      payload = {};
    }
    const idemKey = payload[IDEM_FIELD]
      ? String(payload[IDEM_FIELD])
      : buildIdempotencyKey(tenantId, Number(job.integration_id), job.event_type, payload);
    delete payload[IDEM_FIELD];

    const outcome = await executeOutbound({
      tenantId,
      integration,
      provider: job.provider,
      eventType: job.event_type,
      payload,
      idempotencyKey: idemKey,
      fromQueueId: Number(job.id),
      skipQueue: true,
    });

    if (outcome.status === "ok") {
      await query("UPDATE marketplace_outbound_queue SET status = 'done', attempts = attempts + 1, last_error = NULL WHERE id = ? AND tenant_id = ?", [Number(job.id), Number(job.tenant_id)]);
      summary.done += 1;
      continue;
    }
    if (outcome.status === "not_configured") {
      await query("UPDATE marketplace_outbound_queue SET status = 'blocked', last_error = 'NOT_CONFIGURED' WHERE id = ? AND tenant_id = ?", [Number(job.id), Number(job.tenant_id)]);
      continue;
    }

    const decision = decideRetry(Number(job.attempts), Number(job.max_attempts));
    if (decision.retry) {
      await query(
        "UPDATE marketplace_outbound_queue SET attempts = attempts + 1, next_attempt_at = ?, last_error = ? WHERE id = ? AND tenant_id = ?",
        [new Date(Date.now() + RETRY.BACKOFF_MS[decision.delayIndex]), outcome.errorMessage || "failed", Number(job.id), Number(job.tenant_id)]
      );
      summary.failed += 1;
    } else {
      await query(
        "UPDATE marketplace_outbound_queue SET attempts = attempts + 1, status = 'dead', last_error = ? WHERE id = ? AND tenant_id = ?",
        [outcome.errorMessage || "failed", Number(job.id), Number(job.tenant_id)]
      );
      summary.dead += 1;
    }
  }
  return summary;
}

/** Register the recurring retry job (idempotent). */
function registerRetryJob() {
  scheduler.register(RETRY_JOB_NAME, {
    everyMs: RETRY_JOB_INTERVAL_MS,
    handler: async () => runOutboundRetryJob(),
    runOnStart: false,
  });
}
registerRetryJob();

/* -------------------------------------------------------------------------- */
/* The executor                                                                */
/* -------------------------------------------------------------------------- */

/**
 * The integrations of a tenant (reuse the A7 table).
 * @param {number} tenantId
 * @param {string} [provider]
 */
async function listIntegrations(tenantId, provider = null) {
  const where = ["tenant_id = ?"];
  const params = [Number(tenantId)];
  if (provider) {
    where.push("provider = ?");
    params.push(String(provider).toLowerCase());
  }
  return query(
    `SELECT id, outlet_id, provider, display_name, is_enabled, auto_accept, settings, updated_at
       FROM aggregator_integrations
      WHERE ${where.join(" AND ")}
      ORDER BY provider ASC`,
    params
  );
}

/**
 * @param {number} tenantId
 * @param {number} integrationId
 */
async function getIntegration(tenantId, integrationId) {
  const row = await queryOne(
    `SELECT id, outlet_id, provider, display_name, is_enabled, auto_accept, settings, updated_at
       FROM aggregator_integrations
      WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [Number(integrationId), Number(tenantId)]
  );
  if (!row) {
    throw AppError.notFound("AGGREGATOR_INTEGRATION_NOT_FOUND", "Integration not found");
  }
  return row;
}

/**
 * The NOT_CONFIGURED answer â€” an honest, structured failure.
 * @param {string} provider
 * @param {string} eventType
 * @returns {{ok:false, status:"not_configured", code:"NOT_CONFIGURED", message:string}}
 */
/* notConfigured is pure — in marketplace/pure.js */

/**
 * Run one outbound call through its provider adapter.
 *
 * @param {object} input
 * @param {number} input.tenantId
 * @param {object} input.integration the `aggregator_integrations` row
 * @param {string} input.eventType one of EVENT_TYPES
 * @param {object} input.payload the call payload
 * @param {string} [input.idempotencyKey] deterministic key forwarded as an
 *   Idempotency-Key header so a timed-out call retried by the provider is not
 *   delivered twice
 * @param {boolean} [input.skipQueue] do not re-enqueue (the retry job calls this)
 * @param {number|null} [input.fromQueueId]
 * @returns {Promise<{ok:boolean, status:string, code?:string, message?:string, http_status?:number, response?:*}>}
 */
async function executeOutbound(input = {}) {
  const provider = String(input.provider || "").toLowerCase().trim();
  if (!PROVIDERS.includes(provider)) {
    throw AppError.badRequest("INVALID_PROVIDER", `INVALID_PROVIDER: unknown marketplace "${input.provider}"`);
  }
  const eventType = String(input.eventType || "");
  if (!EVENT_TYPES.includes(eventType)) {
    throw AppError.badRequest("INVALID_EVENT_TYPE", `INVALID_EVENT_TYPE: unknown outbound event "${eventType}"`);
  }

  const adapter = getAdapter(provider);
  const credentials = readOutboundCredentials(input.integration);

  if (!credentials) {
    const answer = notConfigured(provider, eventType);
    await recordEvent({
      tenantId: input.tenantId,
      integrationId: input.integration?.id ?? null,
      provider,
      eventType,
      status: "not_configured",
      errorMessage: answer.message,
      deliveryOrderId: input.payload?.delivery_order_id ?? null,
      externalOrderId: input.payload?.external_order_id ?? null,
    });
    return answer;
  }

  // A deterministic key is shared by the immediate call and every retry of the
  // same queue row. The provider decides whether to honour it; forwarding it as
  // a standard header keeps the mechanism provider-agnostic (P040-07).
  const idemKey = input.idempotencyKey || buildIdempotencyKey(
    input.tenantId, input.integration?.id, eventType, input.payload
  );
  const httpWithIdempotency = ({ url, options = {} }) => httpRequest({
    url,
    options: {
      ...options,
      headers: { ...(options.headers || {}), "Idempotency-Key": idemKey },
    },
  });

  let call;
  try {
    call = await adapter.execute({
      eventType,
      payload: input.payload || {},
      credentials,
      http: httpWithIdempotency,
    });
  } catch (error) {
    call = { ok: false, status: "failed", error: String(error.message || "adapter error") };
  }

  const outcome = call.ok
    ? { ok: true, status: "ok", http_status: call.status, response: call.body }
    : {
        ok: false,
        status: "failed",
        http_status: call.status ?? null,
        code: call.code || "PROVIDER_CALL_FAILED",
        message: call.error || "The provider rejected the call",
        response: call.body ?? null,
      };

  await recordEvent({
    tenantId: input.tenantId,
    integrationId: input.integration?.id ?? null,
    provider,
    eventType,
    status: outcome.status,
    httpStatus: outcome.http_status ?? null,
    requestSummary: adapter.describeRequest ? adapter.describeRequest(eventType, input.payload || {}) : eventType,
    responseSummary: outcome.response ? JSON.stringify(outcome.response) : null,
    errorMessage: outcome.ok ? null : outcome.message,
    deliveryOrderId: input.payload?.delivery_order_id ?? null,
    externalOrderId: input.payload?.external_order_id ?? null,
  });

  if (!outcome.ok && !input.skipQueue) {
    await enqueueRetry({
      tenantId: input.tenantId,
      integrationId: input.integration.id,
      provider,
      eventType,
      payload: input.payload,
      idempotencyKey: idemKey,
      errorMessage: outcome.message,
    });
  }

  if (outcome.ok) {
    events.emit("marketplace.outbound_ok", {
      tenant_id: input.tenantId,
      provider,
      event_type: eventType,
    });
  }
  return outcome;
}

/* -------------------------------------------------------------------------- */
/* Public API                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Test the connection of an integration ("check credentials").
 * @param {number} tenantId
 * @param {number} integrationId
 */
async function testConnection(tenantId, integrationId) {
  const integration = await getIntegration(tenantId, integrationId);
  return executeOutbound({
    tenantId,
    integration,
    provider: integration.provider,
    eventType: "test_connection",
    payload: {},
    skipQueue: true, // a credential probe is never retried automatically
  });
}

/**
 * Push the catalogue (menu items with prices and availability) of a tenant to
 * one provider integration.
 *
 * The local dishes are mapped to their provider item ids by
 * `marketplace_item_map`; a dish without a mapping is created with a generated
 * provider item id (`mp_<tenant>_<item>`).
 *
 * @param {number} tenantId
 * @param {number} integrationId
 * @param {{menu_item_ids?:number[]}} [opts]
 */
async function pushCatalogue(tenantId, integrationId, opts = {}) {
  const integration = await getIntegration(tenantId, integrationId);
  const provider = integration.provider;

  const items = await query(
    `SELECT i.id, i.title, i.description, i.price, i.is_available, i.is_enabled, i.image,
            m.provider_item_id, m.price AS mapped_price, m.is_available AS mapped_available
       FROM menu_items i
       LEFT JOIN marketplace_item_map m
         ON m.menu_item_id = i.id AND m.tenant_id = i.tenant_id AND m.integration_id = ?
      WHERE i.tenant_id = ?${opts.menu_item_ids?.length ? ` AND i.id IN (${opts.menu_item_ids.map(() => "?").join(",")})` : ""}`,
    opts.menu_item_ids?.length ? [Number(integrationId), Number(tenantId), ...opts.menu_item_ids.map(Number)] : [Number(integrationId), Number(tenantId)]
  );

  const adapter = getAdapter(provider);
  const payload = adapter.buildCataloguePayload(
    items.map((row) => ({
      menu_item_id: Number(row.id),
      provider_item_id: row.provider_item_id || `mp_${tenantId}_${row.id}`,
      title: row.title,
      description: row.description || null,
      price: row.mapped_price !== null && row.mapped_price !== undefined ? Number(row.mapped_price) : Number(row.price || 0),
      image: row.image || null,
      is_available: Number(row.is_available === 0 || row.mapped_available === 0 ? 0 : 1),
    }))
  );

  return executeOutbound({
    tenantId,
    integration,
    provider,
    eventType: "catalogue_push",
    payload,
  });
}

/**
 * Record the item mapping of a provider push (local dish -> provider item).
 * @param {number} tenantId
 * @param {number} integrationId
 * @param {Array<{menu_item_id:number, provider_item_id?:string, price?:number, is_available?:boolean}>} mappings
 */
async function saveItemMappings(tenantId, integrationId, mappings = []) {
  const integration = await getIntegration(tenantId, integrationId);
  for (const entry of Array.isArray(mappings) ? mappings : []) {
    const menuItemId = Number(entry.menu_item_id);
    if (!Number.isInteger(menuItemId) || menuItemId <= 0) continue;
    await query(
      `INSERT INTO marketplace_item_map
         (tenant_id, integration_id, provider, menu_item_id, provider_item_id, title,
          price, is_available, last_pushed_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?, NOW())
       ON DUPLICATE KEY UPDATE
         provider_item_id = VALUES(provider_item_id),
         price = VALUES(price),
         is_available = VALUES(is_available),
         last_pushed_at = NOW()`,
      [
        Number(tenantId),
        Number(integrationId),
        integration.provider,
        menuItemId,
        entry.provider_item_id ? String(entry.provider_item_id).slice(0, 120) : null,
        entry.price === undefined || entry.price === null ? null : Number(entry.price),
        entry.is_available === false ? 0 : 1,
      ]
    );
  }
  return { saved: true, count: Array.isArray(mappings) ? mappings.length : 0 };
}

/**
 * The item mapping of an integration.
 * @param {number} tenantId
 * @param {number} integrationId
 */
async function listItemMappings(tenantId, integrationId) {
  return query(
    `SELECT m.*, i.title AS local_title, i.price AS local_price
       FROM marketplace_item_map m
       LEFT JOIN menu_items i ON i.id = m.menu_item_id AND i.tenant_id = m.tenant_id
      WHERE m.tenant_id = ? AND m.integration_id = ?
      ORDER BY m.menu_item_id ASC`,
    [Number(tenantId), Number(integrationId)]
  );
}

/**
 * Push the out-of-stock state of one dish to a provider.
 * @param {number} tenantId
 * @param {number} integrationId
 * @param {{menu_item_id:number, is_available:boolean}} payload
 */
async function pushAvailability(tenantId, integrationId, payload = {}) {
  const integration = await getIntegration(tenantId, integrationId);
  const mapping = await queryOne(
    `SELECT * FROM marketplace_item_map
      WHERE tenant_id = ? AND integration_id = ? AND menu_item_id = ? LIMIT 1`,
    [Number(tenantId), Number(integrationId), Number(payload.menu_item_id)]
  );

  return executeOutbound({
    tenantId,
    integration,
    provider: integration.provider,
    eventType: "availability_push",
    payload: {
      menu_item_id: Number(payload.menu_item_id),
      provider_item_id: mapping?.provider_item_id || `mp_${tenantId}_${Number(payload.menu_item_id)}`,
      is_available: payload.is_available !== false,
    },
  });
}

/**
 * The delivery order of a tenant (by id or external id).
 * @param {number} tenantId
 * @param {{delivery_order_id?:number, external_order_id?:string}} ref
 */
async function findDeliveryOrder(tenantId, ref = {}) {
  if (ref.delivery_order_id) {
    return queryOne(
      "SELECT * FROM delivery_orders WHERE id = ? AND tenant_id = ? LIMIT 1",
      [Number(ref.delivery_order_id), Number(tenantId)]
    );
  }
  if (ref.external_order_id) {
    return queryOne(
      `SELECT * FROM delivery_orders
        WHERE tenant_id = ? AND channel = 'aggregator' AND external_order_id = ? LIMIT 1`,
      [Number(tenantId), String(ref.external_order_id)]
    );
  }
  return null;
}

/**
 * Accept or reject an incoming platform order.
 * @param {number} tenantId
 * @param {number} integrationId
 * @param {{delivery_order_id?:number, external_order_id?:string, accept:boolean, reason?:string}} payload
 */
async function respondToOrder(tenantId, integrationId, payload = {}) {
  const integration = await getIntegration(tenantId, integrationId);
  const order = await findDeliveryOrder(tenantId, payload);
  if (!order) {
    throw AppError.notFound("DELIVERY_ORDER_NOT_FOUND", "Delivery order not found");
  }

  const eventType = payload.accept ? "order_accept" : "order_reject";
  const outcome = await executeOutbound({
    tenantId,
    integration,
    provider: integration.provider,
    eventType,
    payload: {
      delivery_order_id: Number(order.id),
      external_order_id: order.external_order_id,
      reason: payload.reason ?? null,
    },
  });

  // A successful platform round trip advances the local state machine.
  if (outcome.ok && payload.accept && String(order.status) === "pending") {
    await deliveryService
      .updateDeliveryStatus(tenantId, Number(order.id), "accepted", {
        actor: `marketplace:${integration.provider}`,
        note: "Accepted on the marketplace",
      })
      .catch(() => {});
  }
  return outcome;
}

/**
 * Report the order status to the provider (preparing â†’ ready â†’ picked up â†’
 * delivered) where the provider's API allows it.
 *
 * @param {number} tenantId
 * @param {number} integrationId
 * @param {{delivery_order_id?:number, external_order_id?:string, status:string}} payload
 */
async function updateOrderStatus(tenantId, integrationId, payload = {}) {
  const integration = await getIntegration(tenantId, integrationId);
  const order = await findDeliveryOrder(tenantId, payload);
  if (!order) {
    throw AppError.notFound("DELIVERY_ORDER_NOT_FOUND", "Delivery order not found");
  }

  const adapter = getAdapter(integration.provider);
  const providerStatus = adapter.mapOutboundStatus(payload.status);
  if (!providerStatus) {
    throw AppError.badRequest(
      "UNSUPPORTED_STATUS",
      `The ${integration.provider} API has no equivalent of "${payload.status}"`
    );
  }

  return executeOutbound({
    tenantId,
    integration,
    provider: integration.provider,
    eventType: "order_status",
    payload: {
      delivery_order_id: Number(order.id),
      external_order_id: order.external_order_id,
      status: String(payload.status),
      provider_status: providerStatus,
    },
  });
}

/**
 * The queue of a tenant (ops view).
 * @param {number} tenantId
 * @param {{status?:string, limit?:number}} [filters]
 */
async function listQueue(tenantId, filters = {}) {
  const where = ["tenant_id = ?"];
  const params = [Number(tenantId)];
  if (filters.status) {
    where.push("status = ?");
    params.push(String(filters.status));
  }
  const take = Math.floor(Math.min(200, Math.max(1, Number(filters.limit || 50))));
  return query(
    `SELECT * FROM marketplace_outbound_queue
      WHERE ${where.join(" AND ")}
      ORDER BY id DESC
      LIMIT ${take}`,
    params
  );
}

/* -------------------------------------------------------------------------- */
/* FEA-05: 86 — fan-out availability for every connected channel               */
/* -------------------------------------------------------------------------- */

/**
 * Fan out one availability push to EVERY integration of the tenant.
 * Each push is attempted immediately (well within 1 minute); a failed call is
 * enqueued by `executeOutbound` for the bounded retry — never deferred to the
 * 5-minute tick.
 * @param {number} tenantId
 * @param {number} menuItemId
 * @param {{is_available?:boolean, sender?:Function}} [opts] sender overrides the per-integration push (tests)
 * @returns {Promise<Array<{integration_id:number, provider:string, ok:boolean, status:string, code?:string}>>}
 */
async function fanOutAvailability(tenantId, menuItemId, opts = {}) {
  const integrations = await listIntegrations(tenantId);
  const enabled = integrations.filter((it) => Number(it.is_enabled ?? 1) === 1);
  const sender = opts.sender || null;
  const results = [];
  for (const integration of enabled) {
    try {
      const outcome = sender
        ? await sender(tenantId, Number(integration.id), { menu_item_id: Number(menuItemId), is_available: opts.is_available !== false })
        : await pushAvailability(tenantId, Number(integration.id), { menu_item_id: Number(menuItemId), is_available: opts.is_available !== false });
      results.push({
        integration_id: Number(integration.id),
        provider: integration.provider,
        ok: Boolean(outcome && outcome.ok),
        status: (outcome && outcome.status) || "failed",
        code: outcome && outcome.code ? outcome.code : undefined,
      });
    } catch (error) {
      results.push({
        integration_id: Number(integration.id),
        provider: integration.provider,
        ok: false,
        status: "failed",
        code: error && (error.code || error.message) ? String(error.code || error.message) : "FAILED",
      });
    }
  }
  return results;
}

/**
 * Set the availability of a menu item and fan it out to every channel.
 * @param {number} tenantId
 * @param {number} menuItemId
 * @param {boolean} isAvailable
 * @param {{sender?:Function}} [opts]
 */
async function setItemAvailabilityDB(tenantId, menuItemId, isAvailable, opts = {}) {
  const id = Number(menuItemId);
  if (!Number.isInteger(id) || id <= 0) {
    throw AppError.badRequest("MENU_ITEM_ID_REQUIRED", "menu_item_id is required");
  }
  const item = await queryOne(
    "SELECT id, is_enabled FROM menu_items WHERE id = ? AND tenant_id = ? LIMIT 1",
    [id, Number(tenantId)]
  );
  if (!item) {
    throw AppError.notFound("MENU_ITEM_NOT_FOUND", "Menu item not found");
  }
  // Availability is independent of visibility: marking a dish out of stock must
  // not hide/disable it, nor resurrect a dish that was manually disabled.
  // Only `is_available` is written here (never `is_enabled`).
  await query("UPDATE menu_items SET is_available = ? WHERE tenant_id = ? AND id = ?", [
    isAvailable ? 1 : 0,
    Number(tenantId),
    id,
  ]);
  events.emit("menu.updated", { tenant_id: Number(tenantId), menu_item_id: id, is_available: Boolean(isAvailable) });
  const pushes = await fanOutAvailability(tenantId, id, { is_available: Boolean(isAvailable), sender: opts.sender });
  events.emit("marketplace.availability_fanned_out", {
    tenant_id: Number(tenantId),
    menu_item_id: id,
    is_available: Boolean(isAvailable),
    pushes,
  });
  return {
    menu_item_id: id,
    is_available: Boolean(isAvailable),
    is_enabled: Boolean(item.is_enabled),
    pushes,
    fanned_out: pushes.length,
    queued_at: new Date().toISOString(),
  };
}

/**
 * Mark a menu item out of stock: pause it locally and push the pause to every
 * connected marketplace channel within 1 minute (immediate attempt + enqueue
 * on failure).
 * @param {number} tenantId
 * @param {number} menuItemId
 * @param {{sender?:Function}} [opts]
 */
async function markItemOutOfStockDB(tenantId, menuItemId, opts = {}) {
  return setItemAvailabilityDB(tenantId, menuItemId, false, opts);
}

module.exports = {
  PROVIDERS,
  EVENT_TYPES,
  RETRY,
  RETRY_JOB_NAME,
  getAdapter,
  readOutboundCredentials,
  saveOutboundCredentials,
  httpRequest,
  recordEvent,
  listEvents,
  enqueueRetry,
  buildIdempotencyKey,
  decideRetry,
  runOutboundRetryJob,
  registerRetryJob,
  listIntegrations,
  getIntegration,
  notConfigured,
  executeOutbound,
  testConnection,
  pushCatalogue,
  saveItemMappings,
  listItemMappings,
  pushAvailability,
  respondToOrder,
  updateOrderStatus,
  listQueue,
  fanOutAvailability,
  setItemAvailabilityDB,
  markItemOutOfStockDB,
};

