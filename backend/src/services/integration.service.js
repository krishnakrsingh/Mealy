/**
 * Integration registry and providers.
 *
 * Every provider is described once in `INTEGRATION_REGISTRY` with the config
 * schema it accepts. A tenant enables a provider, stores its configuration
 * (public parts in `integration_configs`) and its secrets (encrypted in
 * `gateway_credentials` through `src/utils/crypto.js`).
 *
 * IMPORTANT HONESTY NOTE
 * ----------------------
 * The TSE / electronic fiscal register provider is a STUB. It is not
 * implemented for the target jurisdiction. Every call to it answers with
 * `status: "skipped"` and an explicit message — it never pretends to have
 * registered a fiscal document.
 */

const jwt = require("jsonwebtoken");
const { query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");
const credentialCrypto = require("../utils/crypto");
const { assertSafeOutboundUrl } = require("../utils/urlSafety");
const reports = require("./reports.service");

/* -------------------------------------------------------------------------- */
/* Registry                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * The providers the platform knows about.
 */
const INTEGRATION_REGISTRY = [
  {
    id: "google-sheets",
    name: "Google Sheets Export",
    category: "export",
    description: "Appends a report or a query result to a Google Sheets spreadsheet.",
    implemented: true,
    requiresSecrets: true,
    configSchema: {
      spreadsheet_id: { type: "string", required: true, label: "Spreadsheet ID" },
      sheet_name: { type: "string", required: false, default: "Sheet1", label: "Sheet name" },
      range: { type: "string", required: false, default: "A1", label: "Range" },
      mode: {
        type: "enum",
        required: false,
        default: "service_account",
        options: ["service_account", "webhook"],
        label: "Transport",
      },
      webhook_url: { type: "string", required: false, label: "Apps Script / webhook URL" },
    },
    secretSchema: {
      service_account_email: { type: "string", required: false, label: "Service account e-mail" },
      private_key: { type: "string", required: false, label: "Service account private key" },
    },
  },
  {
    id: "csv-export",
    name: "CSV / Excel Export Service",
    category: "export",
    description: "Builds a CSV / spreadsheet friendly payload out of any report.",
    implemented: true,
    requiresSecrets: false,
    configSchema: {
      delimiter: { type: "string", required: false, default: ",", label: "Delimiter" },
      include_header: { type: "boolean", required: false, default: true, label: "Include header row" },
      report_id: { type: "string", required: false, label: "Default report id" },
    },
    secretSchema: {},
  },
  {
    id: "tse-fiscal-register",
    name: "TSE / Electronic Fiscal Register",
    category: "fiscalisation",
    description: "Electronic fiscal register of the target jurisdiction.",
    implemented: false,
    requiresSecrets: false,
    configSchema: {
      jurisdiction: { type: "string", required: false, label: "Jurisdiction" },
      device_id: { type: "string", required: false, label: "Fiscal device id" },
    },
    secretSchema: {},
    note: "NOT IMPLEMENTED for the target jurisdiction. This provider is a stub and never registers a fiscal document.",
  },
  {
    id: "twilio-whatsapp",
    name: "WhatsApp Business (Twilio)",
    category: "messaging",
    description: "Sends WhatsApp messages through the Twilio Business API.",
    implemented: true,
    requiresSecrets: true,
    configSchema: {
      from: { type: "string", required: false, label: "Sender number" },
      mode: { type: "enum", required: false, default: "sandbox", options: ["sandbox", "live"], label: "Mode" },
    },
    secretSchema: {
      account_sid: { type: "string", required: true, label: "Twilio Account SID" },
      auth_token: { type: "string", required: true, label: "Twilio Auth Token" },
    },
  },
  {
    id: "webhook",
    name: "Generic Webhook",
    category: "webhook",
    description: "POSTs a signed event to a customer supplied URL.",
    implemented: true,
    requiresSecrets: true,
    configSchema: {
      url: { type: "string", required: true, label: "Target URL" },
      events: { type: "string", required: false, label: "Comma separated event keys" },
      timeout_ms: { type: "number", required: false, default: 5000, label: "Timeout (ms)" },
    },
    secretSchema: {
      signing_secret: { type: "string", required: false, label: "Signing secret" },
    },
  },
];

/** Provider lookup by id. */
const REGISTRY_BY_ID = new Map(INTEGRATION_REGISTRY.map((provider) => [provider.id, provider]));

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Parse a JSON column.
 * @param {*} value
 */
function parseJson(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch (error) {
    return null;
  }
}

/**
 * Sign a webhook payload.
 *
 * The signature is `HMAC-SHA256(secret, "<timestamp>.<body>")` — the classic
 * "signed payload" scheme used by most providers.
 *
 * @param {string} secret
 * @param {string} body
 * @param {number} [timestamp]
 * @returns {string}
 */
function signWebhookPayload(secret, body, timestamp = Math.floor(Date.now() / 1000)) {
  if (!secret) return "";
  const crypto = require("crypto");
  return crypto.createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

/**
 * Build a CSV payload out of a report table.
 * @param {object} table
 * @param {object} [options] { delimiter, includeHeader }
 */
function tableToCsv(table, options = {}) {
  const delimiter = options.delimiter || ",";
  const includeHeader = options.includeHeader !== false;
  const columns = (table && table.columns) || [];
  const rows = (table && table.rows) || [];

  const escape = (value) => {
    const text = value === null || value === undefined ? "" : String(value);
    if (text.includes(delimiter) || text.includes('"') || text.includes("\n")) {
      return `"${text.replace(/"/g, '""')}"`;
    }
    return text;
  };

  const lines = [];
  if (includeHeader) {
    lines.push(columns.map((column) => escape(column.label)).join(delimiter));
  }
  for (const row of rows) {
    lines.push(columns.map((column) => escape(row[column.key])).join(delimiter));
  }
  return lines.join("\n");
}

/* -------------------------------------------------------------------------- */
/* Tenant state                                                                */
/* -------------------------------------------------------------------------- */

/**
 * The stored configuration of a provider for a tenant.
 * @param {number} tenantId
 * @param {string} providerId
 */
async function getConfigRow(tenantId, providerId) {
  const row = await queryOne(
    `SELECT id, tenant_id, provider_id, is_enabled, config, status, last_run_at, last_success_at, last_error
       FROM integration_configs
      WHERE tenant_id = ? AND provider_id = ?`,
    [tenantId, providerId]
  );
  if (!row) return null;
  return { ...row, config: parseJson(row.config) };
}

/**
 * Store the encrypted secrets of a provider.
 * @param {number} tenantId
 * @param {string} providerId
 * @param {object} secrets
 */
async function saveSecrets(tenantId, providerId, secrets) {
  const keys = Object.keys(secrets || {}).filter((key) => secrets[key] !== undefined && secrets[key] !== null && secrets[key] !== "");
  if (!keys.length) return false;

  const payload = {};
  for (const key of keys) payload[key] = String(secrets[key]);

  const encrypted = credentialCrypto.encrypt(JSON.stringify(payload));

  await query(
    `INSERT INTO gateway_credentials (tenant_id, gateway, credentials, is_active, mode)
     VALUES (?, ?, ?, 1, 'live')
     ON DUPLICATE KEY UPDATE credentials = VALUES(credentials), is_active = 1`,
    [tenantId, providerId, JSON.stringify(encrypted)]
  );

  return true;
}

/**
 * Read the decrypted secrets of a provider.
 * @param {number} tenantId
 * @param {string} providerId
 */
async function readSecrets(tenantId, providerId) {
  const row = await queryOne(
    "SELECT credentials FROM gateway_credentials WHERE tenant_id = ? AND gateway = ? LIMIT 1",
    [tenantId, providerId]
  );
  if (!row || !row.credentials) return null;

  let encrypted = row.credentials;
  if (typeof encrypted === "string") {
    try {
      encrypted = JSON.parse(encrypted);
    } catch (error) {
      return null;
    }
  }

  try {
    const decrypted = credentialCrypto.decrypt(encrypted);
    return typeof decrypted === "string" ? JSON.parse(decrypted) : decrypted;
  } catch (error) {
    console.error("[integrations] could not decrypt the secrets:", error.message);
    return null;
  }
}

/**
 * Is a provider configured for the tenant?
 * @param {number} tenantId
 * @param {string} providerId
 */
async function isConfigured(tenantId, providerId) {
  const provider = REGISTRY_BY_ID.get(providerId);
  if (!provider) return false;

  const configRow = await getConfigRow(tenantId, providerId);
  const config = (configRow && configRow.config) || {};

  const missing = Object.entries(provider.configSchema || {})
    .filter(([, definition]) => definition.required)
    .filter(([key]) => !config[key]);

  if (missing.length) return false;

  if (provider.requiresSecrets) {
    const secrets = await readSecrets(tenantId, providerId);
    if (!secrets) return false;
    const requiredSecrets = Object.entries(provider.secretSchema || {})
      .filter(([, definition]) => definition.required)
      .filter(([key]) => !secrets[key]);
    if (requiredSecrets.length) return false;
  }

  return true;
}

/**
 * The merged view of the registry and the tenant state.
 * @param {number} tenantId
 */
async function listIntegrations(tenantId) {
  const rows = await query(
    "SELECT provider_id, is_enabled, config, status, last_run_at, last_success_at, last_error FROM integration_configs WHERE tenant_id = ?",
    [tenantId]
  );
  const byProvider = new Map(rows.map((row) => [row.provider_id, row]));

  const result = [];
  for (const provider of INTEGRATION_REGISTRY) {
    const row = byProvider.get(provider.id);
    const config = row ? parseJson(row.config) : {};
    const configured = await isConfigured(tenantId, provider.id);

    result.push({
      id: provider.id,
      name: provider.name,
      category: provider.category,
      description: provider.description,
      implemented: provider.implemented,
      note: provider.note || null,
      requiresSecrets: provider.requiresSecrets,
      configSchema: provider.configSchema,
      secretSchema: provider.secretSchema,
      enabled: row ? Number(row.is_enabled) === 1 : false,
      configured,
      status: row ? row.status : configured ? "configured" : "unconfigured",
      config: config || {},
      lastRunAt: row ? row.last_run_at : null,
      lastSuccessAt: row ? row.last_success_at : null,
      lastError: row ? row.last_error : null,
    });
  }

  return result;
}

/**
 * One integration.
 * @param {number} tenantId
 * @param {string} providerId
 */
async function getIntegration(tenantId, providerId) {
  const provider = REGISTRY_BY_ID.get(providerId);
  if (!provider) throw AppError.notFound("INTEGRATION_NOT_FOUND", "Unknown integration");

  const all = await listIntegrations(tenantId);
  return all.find((entry) => entry.id === providerId);
}

/**
 * The health of every integration of a tenant.
 * @param {number} tenantId
 */
async function getStatus(tenantId) {
  const integrations = await listIntegrations(tenantId);
  return integrations.map((integration) => ({
    id: integration.id,
    name: integration.name,
    category: integration.category,
    implemented: integration.implemented,
    enabled: integration.enabled,
    configured: integration.configured,
    status: integration.status,
    lastRunAt: integration.lastRunAt,
    lastSuccessAt: integration.lastSuccessAt,
    lastError: integration.lastError,
  }));
}

/**
 * Enable a provider for a tenant.
 * @param {number} tenantId
 * @param {string} providerId
 * @param {object} [options] { config, secrets }
 */
async function enableIntegration(tenantId, providerId, options = {}) {
  const provider = REGISTRY_BY_ID.get(providerId);
  if (!provider) throw AppError.notFound("INTEGRATION_NOT_FOUND", "Unknown integration");
  if (!provider.implemented) {
    throw AppError.badRequest(
      "INTEGRATION_NOT_IMPLEMENTED",
      provider.note || "This integration is not implemented"
    );
  }

  const config = options.config || {};

  if (options.secrets) {
    await saveSecrets(tenantId, providerId, options.secrets);
  }

  const configured = await isConfigured(tenantId, providerId);

  await query(
    `INSERT INTO integration_configs (tenant_id, provider_id, is_enabled, config, status)
     VALUES (?, ?, 1, ?, ?)
     ON DUPLICATE KEY UPDATE is_enabled = 1, config = VALUES(config), status = VALUES(status)`,
    [tenantId, providerId, JSON.stringify(config), configured ? "configured" : "unconfigured"]
  );

  return getIntegration(tenantId, providerId);
}

/**
 * Disable a provider for a tenant.
 * @param {number} tenantId
 * @param {string} providerId
 */
async function disableIntegration(tenantId, providerId) {
  const provider = REGISTRY_BY_ID.get(providerId);
  if (!provider) throw AppError.notFound("INTEGRATION_NOT_FOUND", "Unknown integration");

  await query(
    `INSERT INTO integration_configs (tenant_id, provider_id, is_enabled, config, status)
     VALUES (?, ?, 0, NULL, 'disabled')
     ON DUPLICATE KEY UPDATE is_enabled = 0, status = 'disabled'`,
    [tenantId, providerId]
  );

  return getIntegration(tenantId, providerId);
}

/**
 * Update the configuration of a provider.
 * @param {number} tenantId
 * @param {string} providerId
 * @param {object} config
 */
async function updateConfig(tenantId, providerId, config) {
  const provider = REGISTRY_BY_ID.get(providerId);
  if (!provider) throw AppError.notFound("INTEGRATION_NOT_FOUND", "Unknown integration");

  await query(
    `INSERT INTO integration_configs (tenant_id, provider_id, is_enabled, config, status)
     VALUES (?, ?, 0, ?, 'unconfigured')
     ON DUPLICATE KEY UPDATE config = VALUES(config)`,
    [tenantId, providerId, JSON.stringify(config || {})]
  );

  const configured = await isConfigured(tenantId, providerId);
  await query("UPDATE integration_configs SET status = ? WHERE tenant_id = ? AND provider_id = ?", [
    configured ? "configured" : "unconfigured",
    tenantId,
    providerId,
  ]);

  return getIntegration(tenantId, providerId);
}

/* -------------------------------------------------------------------------- */
/* Providers                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Google Sheets — append rows through the Sheets API (service account) or
 * through an Apps Script / webhook endpoint.
 */
async function runGoogleSheets(tenantId, providerId, action, payload) {
  const configRow = await getConfigRow(tenantId, providerId);
  const config = (configRow && configRow.config) || {};
  const secrets = (await readSecrets(tenantId, providerId)) || {};

  const mode = config.mode || "service_account";
  const spreadsheetId = config.spreadsheet_id;
  const sheetName = config.sheet_name || "Sheet1";

  const rows = payload && Array.isArray(payload.rows) ? payload.rows : [];
  const values = (rows || []).map((row) => (Array.isArray(row) ? row : Object.values(row)));

  if (mode === "webhook") {
    if (!config.webhook_url) {
      return { status: "skipped", reason: "NO_WEBHOOK_URL", message: "Set a webhook_url for the Sheets provider." };
    }
    const body = JSON.stringify({ spreadsheetId, sheetName, values });
    // The webhook URL is tenant-configured — refuse to fetch an internal
    // address (SSRF).
    const target = await assertSafeOutboundUrl(config.webhook_url, { label: "webhook URL" });
    const response = await fetch(target.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    if (!response.ok) {
      return { status: "failed", message: `The webhook responded with HTTP ${response.status}` };
    }
    return { status: "success", message: `Queued ${values.length} rows`, transport: "webhook" };
  }

  // service account flow
  if (!secrets.service_account_email || !secrets.private_key) {
    return {
      status: "skipped",
      reason: "MISSING_CREDENTIALS",
      message: "Store the service account e-mail and private key to export to Google Sheets.",
    };
  }
  if (!spreadsheetId) {
    return { status: "skipped", reason: "MISSING_SHEET_ID", message: "Set the spreadsheet_id in the configuration." };
  }

  try {
    const token = await getGoogleAccessToken(secrets);
    if (!token) {
      return { status: "failed", message: "Could not obtain a Google access token." };
    }

    const range = encodeURIComponent(`${sheetName}!${config.range || "A1"}`);
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${range}:append?valueInputOption=USER_ENTERED`;
    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ values }),
    });

    if (!response.ok) {
      const text = await response.text().catch(() => "");
      return { status: "failed", message: `Google Sheets responded with HTTP ${response.status}: ${text.slice(0, 200)}` };
    }

    return { status: "success", message: `Appended ${values.length} rows to ${sheetName}`, transport: "sheets_api" };
  } catch (error) {
    return { status: "failed", message: error.message };
  }
}

/**
 * Exchange a service account key for an access token.
 * @param {object} secrets
 */
async function getGoogleAccessToken(secrets) {
  const now = Math.floor(Date.now() / 1000);
  const assertion = jwt.sign(
    {
      iss: secrets.service_account_email,
      scope: "https://www.googleapis.com/auth/spreadsheets",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    },
    secrets.private_key.replace(/\\n/g, "\n"),
    { algorithm: "RS256" }
  );

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }).toString(),
  });

  if (!response.ok) return null;
  const body = await response.json().catch(() => null);
  return body ? body.access_token : null;
}

/**
 * CSV / Excel export service — builds a CSV payload out of a report.
 */
async function runCsvExport(tenantId, providerId, action, payload) {
  const configRow = await getConfigRow(tenantId, providerId);
  const config = (configRow && configRow.config) || {};

  let table = payload && payload.table ? payload.table : null;

  if (!table && payload && payload.reportId) {
    const type = payload.type || "today";
    const report = await reports.getReportByIdDB(payload.reportId, type, payload.from || null, payload.to || null, tenantId);
    table = (report.tables || [])[0] || null;
  }

  if (!table) {
    return { status: "skipped", reason: "NO_TABLE", message: "Pass a table or a reportId to export." };
  }

  const csv = tableToCsv(table, {
    delimiter: config.delimiter || ",",
    includeHeader: config.include_header !== false,
  });

  return {
    status: "success",
    message: `Built ${(table.rows || []).length} rows`,
    csv,
    filename: `${table.title || "export"}.csv`.replace(/[^a-z0-9\-_. ]/gi, "_"),
  };
}

/**
 * TSE / electronic fiscal register — NOT IMPLEMENTED.
 */
async function runTseFiscalRegister() {
  return {
    status: "skipped",
    reason: "NOT_IMPLEMENTED",
    message:
      "The TSE / electronic fiscal register is NOT implemented for the target jurisdiction. No fiscal document was registered.",
  };
}

/**
 * Twilio WhatsApp — send a message.
 */
async function runTwilioWhatsApp(tenantId, providerId, action, payload) {
  const configRow = await getConfigRow(tenantId, providerId);
  const config = (configRow && configRow.config) || {};
  const secrets = (await readSecrets(tenantId, providerId)) || {};

  const mode = config.mode || "sandbox";
  const to = payload && payload.to;
  const body = (payload && payload.body) || "";

  if (mode !== "live") {
    return {
      status: "skipped",
      reason: "SANDBOX_MODE",
      message: "The Twilio provider runs in sandbox mode — the message was NOT delivered.",
    };
  }

  if (!secrets.account_sid || !secrets.auth_token) {
    return { status: "skipped", reason: "MISSING_CREDENTIALS", message: "Store the Twilio credentials first." };
  }
  if (!to) {
    return { status: "skipped", reason: "NO_DESTINATION", message: "Pass a `to` phone number." };
  }

  const from = config.from || secrets.from;
  if (!from) {
    return { status: "skipped", reason: "NO_SENDER", message: "Configure the sender number." };
  }

  try {
    const response = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${secrets.account_sid}/Messages.json`,
      {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${secrets.account_sid}:${secrets.auth_token}`).toString("base64")}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          From: `whatsapp:${from}`,
          To: `whatsapp:${to}`,
          Body: body,
        }).toString(),
      }
    );

    if (!response.ok) {
      return { status: "failed", message: `Twilio responded with HTTP ${response.status}` };
    }
    const parsed = await response.json().catch(() => null);
    return {
      status: "success",
      message: "The WhatsApp message was accepted by Twilio.",
      providerMessageId: parsed && parsed.sid ? parsed.sid : null,
    };
  } catch (error) {
    return { status: "failed", message: error.message };
  }
}

/**
 * Generic webhook — POST a signed event to the customer URL.
 */
async function runWebhook(tenantId, providerId, action, payload) {
  const configRow = await getConfigRow(tenantId, providerId);
  const config = (configRow && configRow.config) || {};
  const secrets = (await readSecrets(tenantId, providerId)) || {};

  if (!config.url) {
    return { status: "skipped", reason: "NO_URL", message: "Configure the target URL of the webhook." };
  }

  const event = (payload && payload.event) || action || "integration.event";
  const body = JSON.stringify({
    event,
    tenantId,
    sentAt: new Date().toISOString(),
    data: (payload && payload.data) || payload || {},
  });

  const timestamp = Math.floor(Date.now() / 1000);
  const signature = signWebhookPayload(secrets.signing_secret, body, timestamp);

  const headers = {
    "Content-Type": "application/json",
    "X-RestroPro-Event": event,
    "X-RestroPro-Timestamp": String(timestamp),
  };
  if (signature) headers["X-RestroPro-Signature"] = signature;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Number(config.timeout_ms) || 5000);

  try {
    // The endpoint URL is tenant-configured — refuse to fetch an internal
    // address (SSRF).
    const target = await assertSafeOutboundUrl(config.url, { label: "endpoint URL" });
    const response = await fetch(target.toString(), {
      method: "POST",
      headers,
      body,
      signal: controller.signal,
    });

    if (!response.ok) {
      return { status: "failed", message: `The endpoint responded with HTTP ${response.status}` };
    }

    return {
      status: "success",
      message: `Delivered the "${event}" event.`,
      signed: Boolean(signature),
      statusCode: response.status,
    };
  } catch (error) {
    return { status: "failed", message: error.message };
  } finally {
    clearTimeout(timeout);
  }
}

/** Provider executors. */
const PROVIDER_RUNNERS = {
  "google-sheets": runGoogleSheets,
  "csv-export": runCsvExport,
  "tse-fiscal-register": runTseFiscalRegister,
  "twilio-whatsapp": runTwilioWhatsApp,
  webhook: runWebhook,
};

/**
 * Run an integration.
 *
 * @param {number} tenantId
 * @param {string} providerId
 * @param {object} [payload] { action, ... }
 * @returns {Promise<object>} the run report
 */
async function runIntegration(tenantId, providerId, payload = {}) {
  const provider = REGISTRY_BY_ID.get(providerId);
  if (!provider) throw AppError.notFound("INTEGRATION_NOT_FOUND", "Unknown integration");

  const configRow = await getConfigRow(tenantId, providerId);
  if (!configRow || Number(configRow.is_enabled) !== 1) {
    return { providerId, status: "skipped", reason: "DISABLED", message: "The integration is disabled." };
  }

  const runner = PROVIDER_RUNNERS[providerId];
  if (!runner) {
    return { providerId, status: "skipped", reason: "NOT_IMPLEMENTED", message: "No runner is registered." };
  }

  const action = payload.action || "run";
  let result;
  try {
    result = await runner(tenantId, providerId, action, payload);
  } catch (error) {
    result = { status: "failed", message: error.message };
  }

  const status = result.status || "failed";
  const now = new Date();

  await query(
    "UPDATE integration_configs SET last_run_at = ?, last_success_at = ?, last_error = ?, status = ? WHERE tenant_id = ? AND provider_id = ?",
    [
      now,
      status === "success" ? now : configRow.last_success_at,
      status === "success" ? null : (result.message || result.reason || "UNKNOWN_ERROR").slice(0, 1000),
      status === "success" ? "healthy" : status === "skipped" ? "configured" : "error",
      tenantId,
      providerId,
    ]
  );

  try {
    await query(
      `INSERT INTO integration_runs (tenant_id, provider_id, action, status, detail, error_message)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        providerId,
        action,
        status === "success" ? "success" : status === "skipped" ? "skipped" : "failed",
        JSON.stringify({ ...result, csv: undefined }).slice(0, 4000),
        status === "success" ? null : (result.message || result.reason || "UNKNOWN_ERROR").slice(0, 1000),
      ]
    );
  } catch (error) {
    console.error("[integrations] could not record the run:", error.message);
  }

  return { providerId, action, ...result };
}

/**
 * The recent runs of an integration.
 * @param {number} tenantId
 * @param {string} [providerId]
 * @param {number} [limit]
 */
async function listRuns(tenantId, providerId, limit = 25) {
  const safeLimit = Math.min(Number(limit) || 25, 100);
  if (providerId) {
    return query(
      `SELECT id, provider_id, action, status, detail, error_message, created_at
         FROM integration_runs
        WHERE tenant_id = ? AND provider_id = ?
        ORDER BY id DESC
        LIMIT ${safeLimit}`,
      [tenantId, providerId]
    );
  }
  return query(
    `SELECT id, provider_id, action, status, detail, error_message, created_at
       FROM integration_runs
      WHERE tenant_id = ?
      ORDER BY id DESC
      LIMIT ${safeLimit}`,
    [tenantId]
  );
}

module.exports = {
  INTEGRATION_REGISTRY,
  REGISTRY_BY_ID,
  PROVIDER_RUNNERS,
  signWebhookPayload,
  tableToCsv,
  listIntegrations,
  getIntegration,
  getStatus,
  isConfigured,
  enableIntegration,
  disableIntegration,
  updateConfig,
  readSecrets,
  saveSecrets,
  runIntegration,
  listRuns,
};
