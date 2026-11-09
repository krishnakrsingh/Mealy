/**
 * Pure integration-registry helpers (no DB access).
 * Extracted from ../integration.service.js (facade): the provider registry
 * and the config / webhook / CSV helpers stay unit-testable without MySQL.
 * The facade keeps every DB query; the export surface stays identical.
 */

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

module.exports = {
  INTEGRATION_REGISTRY,
  REGISTRY_BY_ID,
  parseJson,
  signWebhookPayload,
  tableToCsv,
};
