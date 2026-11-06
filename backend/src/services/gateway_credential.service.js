/**
 * Gateway credentials, gateway catalogue and the shared gateway helpers.
 *
 * This module owns three things:
 *
 *   1. The catalogue of the payment gateways RestroPro can drive, the fields
 *      each gateway needs and the driver that implements it.
 *   2. The CRUD over `gateway_credentials` — the per tenant, per gateway,
 *      sandbox/live credential store. The secret material is encrypted with
 *      `src/utils/crypto.js` (AES-256-GCM) and is NEVER returned by a read
 *      endpoint: the API only reports *which* fields are configured.
 *   3. The shared webhook helpers (constant time comparison + a timestamp
 *      freshness window) that every driver uses.
 *
 * HONESTY RULE
 * ------------
 * A driver that runs in sandbox mode stops at `initiated`. It never reports a
 * captured or settled payment, and it never accepts a webhook. The `sandbox`
 * driver exists exactly for that: it is clearly labelled and it can only ever
 * produce `initiated`.
 */

const crypto = require("crypto");
const { query, queryOne, withTransaction } = require("../db/pool");
const { AppError } = require("../utils/errors");
const credentialCrypto = require("../utils/crypto");

/** Default freshness window for a webhook signature (seconds). */
const DEFAULT_TOLERANCE_SECONDS = 300;

/** The notice that is attached to every sandbox result. */
const SANDBOX_NOTICE =
  "SANDBOX — this is a simulated payment. No real money was taken and no funds were settled.";

/* -------------------------------------------------------------------------- */
/* Shared webhook helpers                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Constant time comparison of two strings.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function timingSafeEqualStr(a, b) {
  const left = Buffer.from(String(a === undefined || a === null ? "" : a), "utf8");
  const right = Buffer.from(String(b === undefined || b === null ? "" : b), "utf8");
  if (left.length === 0 || left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

/**
 * Parse a signature header.
 *
 * Supports the Stripe style `t=<timestamp>,v1=<signature>` and a bare
 * signature.
 *
 * @param {string} value
 * @returns {{timestamp:number|null, signatures:string[]}}
 */
function parseSignatureHeader(value) {
  const raw = String(value === undefined || value === null ? "" : value).trim();
  if (!raw) return { timestamp: null, signatures: [] };

  let timestamp = null;
  const signatures = [];
  for (const part of raw.split(",")) {
    const chunk = part.trim();
    if (!chunk) continue;
    const index = chunk.indexOf("=");
    if (index === -1) {
      signatures.push(chunk);
      continue;
    }
    const key = chunk.slice(0, index).trim().toLowerCase();
    const val = chunk.slice(index + 1).trim();
    if (key === "t") {
      const parsed = Number(val);
      timestamp = Number.isFinite(parsed) ? parsed : null;
      continue;
    }
    signatures.push(val);
  }
  return { timestamp, signatures };
}

/**
 * Is a timestamp inside the freshness window?
 *
 * Both seconds and milliseconds are accepted.
 *
 * @param {number|string} timestamp
 * @param {number} [toleranceSeconds]
 * @param {number} [now] epoch milliseconds
 * @returns {boolean}
 */
function isFreshTimestamp(timestamp, toleranceSeconds = DEFAULT_TOLERANCE_SECONDS, now = Date.now()) {
  const value = Number(timestamp);
  if (!Number.isFinite(value)) return false;
  const ms = value > 1e12 ? value : value * 1000;
  return Math.abs(now - ms) <= Number(toleranceSeconds) * 1000;
}

/**
 * Verify an HMAC-SHA256 signature over a request body.
 *
 * The signed payload is `${timestamp}.${rawBody}` when a timestamp is present
 * (the Stripe scheme) and `${rawBody}` otherwise. The comparison is constant
 * time and a timestamp outside the freshness window is always rejected.
 *
 * @param {{rawBody:string|Buffer, signature:string, secret:string, timestamp?:number|null, toleranceSeconds?:number, now?:number}} params
 * @returns {boolean}
 */
function verifyHmacSignature({
  rawBody,
  signature,
  secret,
  timestamp = null,
  toleranceSeconds = DEFAULT_TOLERANCE_SECONDS,
  now = Date.now(),
} = {}) {
  if (!secret || !rawBody || !signature) return false;

  const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), "utf8");
  const parsed = parseSignatureHeader(signature);
  const candidates = parsed.signatures.length ? parsed.signatures : [String(signature)];

  const effectiveTimestamp =
    parsed.timestamp !== null
      ? parsed.timestamp
      : timestamp !== undefined && timestamp !== null && Number.isFinite(Number(timestamp))
      ? Number(timestamp)
      : null;

  if (effectiveTimestamp !== null && !isFreshTimestamp(effectiveTimestamp, toleranceSeconds, now)) {
    return false;
  }

  const signedPayload =
    effectiveTimestamp !== null
      ? Buffer.concat([Buffer.from(`${effectiveTimestamp}.`, "utf8"), body])
      : body;

  const expectedHex = crypto.createHmac("sha256", secret).update(signedPayload).digest("hex");
  const expectedBase64 = crypto.createHmac("sha256", secret).update(signedPayload).digest("base64");

  for (const candidate of candidates) {
    if (timingSafeEqualStr(expectedHex, candidate)) return true;
    if (timingSafeEqualStr(expectedBase64, candidate)) return true;
  }
  return false;
}

/* -------------------------------------------------------------------------- */
/* The gateway catalogue                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Every gateway RestroPro can drive.
 *
 * `credentials` lists the fields a tenant has to provide. `public` lists the
 * fields that are safe to show back to the browser (identifiers, never
 * secrets).
 */
const GATEWAYS = Object.freeze([
  {
    id: "cash",
    label: "Cash",
    country: "global",
    currencies: ["INR", "USD", "EUR", "GBP", "AED", "ZAR"],
    requires_credentials: false,
    supports_refund: true,
    credentials: [],
    public: [],
  },
  {
    id: "stripe",
    label: "Stripe",
    country: "global",
    currencies: ["USD", "EUR", "GBP", "AUD", "SGD", "INR"],
    requires_credentials: true,
    supports_refund: true,
    credentials: ["secret_key", "publishable_key", "webhook_secret"],
    public: ["publishable_key"],
  },
  {
    id: "razorpay",
    label: "Razorpay",
    country: "IN",
    currencies: ["INR"],
    requires_credentials: true,
    supports_refund: true,
    credentials: ["key_id", "key_secret", "webhook_secret"],
    public: ["key_id"],
  },
  {
    id: "paypal",
    label: "PayPal",
    country: "global",
    currencies: ["USD", "EUR", "GBP", "AUD", "CAD"],
    requires_credentials: true,
    supports_refund: true,
    credentials: ["client_id", "client_secret", "webhook_secret"],
    public: ["client_id"],
  },
  {
    id: "mpesa",
    label: "M-Pesa (Safaricom Daraja)",
    country: "KE",
    currencies: ["KES"],
    requires_credentials: true,
    supports_refund: false,
    credentials: ["consumer_key", "consumer_secret", "shortcode", "passkey", "webhook_secret"],
    public: ["shortcode"],
  },
  {
    id: "jazzcash",
    label: "JazzCash",
    country: "PK",
    currencies: ["PKR"],
    requires_credentials: true,
    supports_refund: true,
    credentials: ["merchant_id", "merchant_password", "merchant_integrity_salt", "username", "webhook_secret"],
    public: ["merchant_id", "username"],
  },
  {
    id: "telebirr",
    label: "Telebirr",
    country: "ET",
    currencies: ["ETB"],
    requires_credentials: true,
    supports_refund: false,
    credentials: ["app_id", "app_secret", "merchant_code", "webhook_secret"],
    public: ["app_id", "merchant_code"],
  },
  {
    id: "sandbox",
    label: "Sandbox (simulated)",
    country: "global",
    currencies: ["INR", "USD", "EUR", "GBP"],
    requires_credentials: false,
    supports_refund: true,
    credentials: [],
    public: [],
  },
]);

/** The ids of the catalogue. */
const GATEWAY_IDS = Object.freeze(GATEWAYS.map((g) => g.id));

/**
 * @param {string} gateway
 * @returns {object|null}
 */
function getGatewayDefinition(gateway) {
  const id = String(gateway || "").toLowerCase();
  return GATEWAYS.find((g) => g.id === id) || null;
}

/* -------------------------------------------------------------------------- */
/* Sandbox + cash drivers                                                      */
/* -------------------------------------------------------------------------- */

/**
 * The clearly labelled sandbox driver.
 *
 * It produces `initiated` and nothing else: it never captures, never settles
 * and never accepts a webhook (a simulation could otherwise fake a payment).
 */
class SandboxProvider {
  constructor() {
    this.name = "sandbox";
    this.isSandbox = true;
    this.mode = "sandbox";
    this.notice = SANDBOX_NOTICE;
  }

  async createIntent({ amountMinor, currency = "INR", receipt = null, notes = null } = {}) {
    const amount = Number(amountMinor);
    if (!Number.isInteger(amount) || amount <= 0) {
      throw AppError.badRequest("INVALID_AMOUNT", "Payment amount must be a positive integer in minor units");
    }
    const intentId = `sandbox_pi_${Date.now().toString(36)}${crypto.randomBytes(4).toString("hex")}`;
    return {
      intentId,
      provider: this.name,
      sandbox: true,
      mode: "sandbox",
      status: "initiated",
      amountMinor: amount,
      currency,
      settled: false,
      receipt,
      notes,
      clientPayload: {
        mode: "sandbox",
        intent_id: intentId,
        amount_minor: amount,
        currency,
        notice: SANDBOX_NOTICE,
      },
      notice: SANDBOX_NOTICE,
    };
  }

  async capture(intentId, amountMinor) {
    return {
      intentId,
      provider: this.name,
      sandbox: true,
      mode: "sandbox",
      status: "initiated",
      amountMinor: Number(amountMinor) || 0,
      settled: false,
      captured: false,
      notice: SANDBOX_NOTICE,
    };
  }

  async settle(intentId) {
    throw AppError.unprocessable(
      "PROVIDER_NOT_IMPLEMENTED",
      "The sandbox provider never settles a payment — no money can move"
    );
  }

  verifyWebhook() {
    return false;
  }

  async refund(intentId, amountMinor) {
    return {
      intentId,
      provider: this.name,
      sandbox: true,
      mode: "sandbox",
      status: "refunded",
      amountMinor: Number(amountMinor) || 0,
      settled: false,
      simulated: true,
      notice: SANDBOX_NOTICE,
    };
  }

  /* A3 compatibility aliases. */
  verifyWebhookSignature() {
    return false;
  }

  createPaymentIntent(params = {}) {
    return this.createIntent(params);
  }

  capturePayment(intentId, amountMinor) {
    return this.capture(intentId, amountMinor);
  }

  settlePayment(intentId) {
    return this.settle(intentId);
  }
}

/**
 * Cash — always available, never needs a gateway.
 *
 * The money is physically in the drawer the moment the cashier takes it, so
 * the driver reports `captured`. It never reports `settled`: the bank
 * settlement happens during the day close.
 */
class CashProvider {
  constructor() {
    this.name = "cash";
    this.isSandbox = false;
    this.mode = "live";
    this.notice = "Cash collected at the counter — the money is in the drawer.";
  }

  async createIntent({ amountMinor, currency = "INR", receipt = null, notes = null } = {}) {
    const amount = Number(amountMinor);
    if (!Number.isInteger(amount) || amount <= 0) {
      throw AppError.badRequest("INVALID_AMOUNT", "Payment amount must be a positive integer in minor units");
    }
    const intentId = `cash_${Date.now().toString(36)}${crypto.randomBytes(4).toString("hex")}`;
    return {
      intentId,
      provider: this.name,
      sandbox: false,
      mode: "live",
      status: "captured",
      amountMinor: amount,
      currency,
      settled: false,
      receipt,
      notes,
      clientPayload: { intent_id: intentId, amount_minor: amount, currency },
      notice: this.notice,
    };
  }

  async capture(intentId, amountMinor) {
    return {
      intentId,
      provider: this.name,
      sandbox: false,
      mode: "live",
      status: "captured",
      amountMinor: Number(amountMinor) || 0,
      settled: false,
      notice: this.notice,
    };
  }

  async settle() {
    throw AppError.unprocessable(
      "PROVIDER_NOT_IMPLEMENTED",
      "Cash is settled by the bank during the day close, not by the payment driver"
    );
  }

  verifyWebhook() {
    return false;
  }

  async refund(intentId, amountMinor) {
    return {
      intentId,
      provider: this.name,
      sandbox: false,
      mode: "live",
      status: "refunded",
      amountMinor: Number(amountMinor) || 0,
      settled: false,
      notice: "Cash returned to the guest.",
    };
  }

  /* A3 compatibility aliases. */
  verifyWebhookSignature() {
    return false;
  }

  createPaymentIntent(params = {}) {
    return this.createIntent(params);
  }

  capturePayment(intentId, amountMinor) {
    return this.capture(intentId, amountMinor);
  }

  settlePayment(intentId) {
    return this.settle(intentId);
  }
}

/* -------------------------------------------------------------------------- */
/* The provider factory                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Read a credential field, accepting both the snake_case and the camelCase
 * spelling (the platform stores snake_case, some callers use camelCase).
 *
 * @param {object} creds
 * @param {string} snake
 * @param {string} camel
 * @returns {string}
 */
function pick(creds, snake, camel) {
  const value = creds[snake] !== undefined && creds[snake] !== null ? creds[snake] : creds[camel];
  return value === undefined || value === null ? "" : String(value);
}

/**
 * Build the driver of a gateway.
 *
 * The drivers are required lazily so this module stays importable without a
 * database and without pulling in the Stripe SDK.
 *
 * @param {string} gateway
 * @param {{mode?:string, credentials?:object}} [options]
 * @returns {object} a driver instance
 */
function buildProvider(gateway, { mode = "sandbox", credentials = {} } = {}) {
  const id = String(gateway || "").toLowerCase();
  const creds = credentials && typeof credentials === "object" ? credentials : {};
  const resolvedMode = mode === "live" ? "live" : "sandbox";

  switch (id) {
    case "stripe": {
      // eslint-disable-next-line global-require, import/no-dynamic-require
      const { StripeProvider } = require("./payment_provider.stripe");
      return new StripeProvider({
        secretKey: pick(creds, "secret_key", "secretKey"),
        publishableKey: pick(creds, "publishable_key", "publishableKey"),
        webhookSecret: pick(creds, "webhook_secret", "webhookSecret"),
        mode: resolvedMode,
      });
    }
    case "razorpay": {
      // eslint-disable-next-line global-require, import/no-dynamic-require
      const { RazorpayProvider } = require("./payment_provider.razorpay");
      return new RazorpayProvider({
        keyId: pick(creds, "key_id", "keyId"),
        keySecret: pick(creds, "key_secret", "keySecret"),
        webhookSecret: pick(creds, "webhook_secret", "webhookSecret"),
        mode: resolvedMode,
      });
    }
    case "paypal": {
      // eslint-disable-next-line global-require, import/no-dynamic-require
      const { PayPalProvider } = require("./payment_provider.paypal");
      return new PayPalProvider({
        clientId: pick(creds, "client_id", "clientId"),
        clientSecret: pick(creds, "client_secret", "clientSecret"),
        webhookSecret: pick(creds, "webhook_secret", "webhookSecret"),
        mode: resolvedMode,
      });
    }
    case "mpesa": {
      // eslint-disable-next-line global-require, import/no-dynamic-require
      const { MpesaProvider } = require("./payment_provider.mpesa");
      return new MpesaProvider({
        consumerKey: pick(creds, "consumer_key", "consumerKey"),
        consumerSecret: pick(creds, "consumer_secret", "consumerSecret"),
        shortcode: pick(creds, "shortcode", "shortCode"),
        passkey: pick(creds, "passkey", "passKey"),
        webhookSecret: pick(creds, "webhook_secret", "webhookSecret"),
        callbackUrl: pick(creds, "callback_url", "callbackUrl"),
        mode: resolvedMode,
      });
    }
    case "jazzcash": {
      // eslint-disable-next-line global-require, import/no-dynamic-require
      const { JazzCashProvider } = require("./payment_provider.jazzcash");
      return new JazzCashProvider({
        merchantId: pick(creds, "merchant_id", "merchantId"),
        merchantPassword: pick(creds, "merchant_password", "merchantPassword") || pick(creds, "password", "password"),
        merchantIntegritySalt:
          pick(creds, "merchant_integrity_salt", "merchantIntegritySalt") || pick(creds, "app_key", "appKey"),
        username: pick(creds, "username", "username"),
        webhookSecret: pick(creds, "webhook_secret", "webhookSecret"),
        mode: resolvedMode,
      });
    }
    case "telebirr": {
      // eslint-disable-next-line global-require, import/no-dynamic-require
      const { TelebirrProvider } = require("./payment_provider.telebirr");
      return new TelebirrProvider({
        appId: pick(creds, "app_id", "appId"),
        appSecret: pick(creds, "app_secret", "appSecret"),
        merchantCode: pick(creds, "merchant_code", "merchantCode"),
        webhookSecret: pick(creds, "webhook_secret", "webhookSecret"),
        returnUrl: pick(creds, "return_url", "returnUrl"),
        notifyUrl: pick(creds, "notify_url", "notifyUrl"),
        mode: resolvedMode,
      });
    }
    case "cash":
    case "none":
      return new CashProvider();
    case "sandbox":
      return new SandboxProvider();
    default:
      return new SandboxProvider();
  }
}

/* -------------------------------------------------------------------------- */
/* Credential storage                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Decrypt a `gateway_credentials.credentials` payload into an object.
 * @param {string|object} raw
 * @returns {object|null}
 */
function decryptCredentials(raw) {
  if (!raw) return null;
  let parsed = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      return null;
    }
  }
  if (!parsed || typeof parsed !== "object" || !parsed.iv || !parsed.content || !parsed.tag) return null;
  try {
    const plaintext = credentialCrypto.decrypt(parsed);
    return JSON.parse(plaintext);
  } catch (error) {
    return null;
  }
}

/**
 * Read the decrypted credentials of a gateway. INTERNAL ONLY — the result
 * must never be returned to a browser.
 *
 * @param {number} tenantId
 * @param {string} gateway
 * @returns {Promise<object|null>}
 */
async function readGatewayCredentials(tenantId, gateway) {
  const row = await queryOne(
    `SELECT id, gateway, credentials, mode, is_active, last_verified_at
       FROM gateway_credentials
      WHERE tenant_id = ? AND gateway = ?
      LIMIT 1`,
    [tenantId, String(gateway || "").toLowerCase()]
  );
  if (!row) return null;
  const credentials = decryptCredentials(row.credentials);
  if (!credentials) return null;
  return {
    id: row.id,
    gateway: row.gateway,
    mode: row.mode,
    is_active: Number(row.is_active) === 1,
    last_verified_at: row.last_verified_at,
    credentials,
  };
}

/**
 * The masked view of the credentials of a tenant — never any secret value.
 *
 * @param {number} tenantId
 * @returns {Promise<Array>}
 */
async function listGatewayCredentialsDB(tenantId) {
  const rows = await query(
    `SELECT id, gateway, mode, is_active, last_verified_at, created_at, updated_at, credentials
       FROM gateway_credentials
      WHERE tenant_id = ?
      ORDER BY gateway ASC`,
    [tenantId]
  );

  const out = [];
  for (const row of rows) {
    const definition = getGatewayDefinition(row.gateway);
    const credentials = decryptCredentials(row.credentials) || {};
    const fields = {};

    for (const field of (definition?.credentials || [])) {
      const value = credentials[field];
      fields[field] = { configured: Boolean(value) };
    }

    const publicFields = {};
    for (const field of (definition?.public || [])) {
      const value = credentials[field];
      if (!value) continue;
      const text = String(value);
      publicFields[field] = text.length > 4 ? `••••${text.slice(-4)}` : text;
    }

    out.push({
      id: row.id,
      gateway: row.gateway,
      label: definition?.label || row.gateway,
      mode: row.mode,
      is_active: Number(row.is_active) === 1,
      configured: Boolean(row.credentials),
      fields,
      public_fields: publicFields,
      last_verified_at: row.last_verified_at,
      created_at: row.created_at,
      updated_at: row.updated_at,
    });
  }
  return out;
}

/**
 * The catalogue of the gateways with the tenant's status.
 * @param {number} tenantId
 */
async function listGatewaysDB(tenantId) {
  const configured = await listGatewayCredentialsDB(tenantId);
  const byGateway = new Map(configured.map((row) => [row.gateway, row]));

  return GATEWAYS.map((definition) => {
    const row = byGateway.get(definition.id) || null;
    return {
      gateway: definition.id,
      label: definition.label,
      country: definition.country,
      currencies: definition.currencies,
      requires_credentials: definition.requires_credentials,
      supports_refund: definition.supports_refund,
      credential_fields: definition.credentials,
      configured: Boolean(row && row.configured),
      mode: row ? row.mode : "sandbox",
      is_active: row ? row.is_active : definition.requires_credentials ? false : true,
      last_verified_at: row ? row.last_verified_at : null,
    };
  });
}

/**
 * Validate the credential payload of a gateway.
 *
 * @param {string} gateway
 * @param {object} credentials
 * @returns {object} the normalised credentials
 */
function validateCredentialPayload(gateway, credentials) {
  const definition = getGatewayDefinition(gateway);
  if (!definition) {
    throw AppError.badRequest("UNKNOWN_GATEWAY", `Unknown gateway "${gateway}"`);
  }
  const payload = credentials && typeof credentials === "object" ? credentials : {};
  const normalised = {};

  for (const field of definition.credentials) {
    const value = payload[field];
    if (value === undefined || value === null || value === "") continue;
    normalised[field] = String(value).trim();
  }

  if (definition.requires_credentials) {
    const missing = definition.credentials
      .filter((field) => field !== "webhook_secret" && !normalised[field])
      .filter((field) => {
        /* JazzCash accepts either merchant_password or password. */
        if (definition.id === "jazzcash" && field === "merchant_password") return false;
        return true;
      });
    if (missing.length) {
      throw AppError.badRequest(
        "INVALID_CREDENTIALS",
        `The ${definition.label} credentials are incomplete (missing: ${missing.join(", ")})`
      );
    }
  }

  return normalised;
}

/**
 * Store (or replace) the credentials of a gateway. The payload is encrypted
 * with AES-256-GCM before it touches the database.
 *
 * @param {number} tenantId
 * @param {string} gateway
 * @param {object} credentials
 * @param {string} [mode] "sandbox" | "live"
 * @returns {Promise<number>} the row id
 */
async function saveGatewayCredentialsDB(tenantId, gateway, credentials, mode = "sandbox") {
  const id = String(gateway || "").toLowerCase();
  const definition = getGatewayDefinition(id);
  if (!definition) throw AppError.badRequest("UNKNOWN_GATEWAY", `Unknown gateway "${gateway}"`);

  const normalised = validateCredentialPayload(id, credentials);
  const resolvedMode = mode === "live" ? "live" : "sandbox";

  if (!credentialCrypto.isConfigured()) {
    throw AppError.internal(
      "CREDENTIAL_ENCRYPTION_NOT_CONFIGURED",
      "CREDENTIAL_ENCRYPTION_KEY is not configured on the server"
    );
  }

  const encrypted = credentialCrypto.encrypt(JSON.stringify(normalised));
  const payload = JSON.stringify(encrypted);

  return withTransaction(async (conn) => {
    const [existing] = await conn.query(
      `SELECT id FROM gateway_credentials WHERE tenant_id = ? AND gateway = ? LIMIT 1`,
      [tenantId, id]
    );

    if (existing && existing.length) {
      await conn.query(
        `UPDATE gateway_credentials
            SET credentials = ?, mode = ?, is_active = 1, updated_at = NOW()
          WHERE id = ? AND tenant_id = ?`,
        [payload, resolvedMode, existing[0].id, tenantId]
      );
      return existing[0].id;
    }

    const [inserted] = await conn.query(
      `INSERT INTO gateway_credentials (tenant_id, gateway, credentials, mode, is_active)
       VALUES (?, ?, ?, ?, 1)`,
      [tenantId, id, payload, resolvedMode]
    );
    return inserted.insertId;
  });
}

/**
 * Rotate the credentials of a gateway.
 *
 * A rotation replaces the secret material but keeps the row (and its audit
 * trail). The old secret is overwritten — it is never kept in clear text.
 *
 * @param {number} tenantId
 * @param {string} gateway
 * @param {object} credentials
 * @param {string} [mode]
 * @returns {Promise<number>}
 */
async function rotateGatewayCredentialsDB(tenantId, gateway, credentials, mode = "sandbox") {
  const id = String(gateway || "").toLowerCase();
  const existing = await queryOne(
    `SELECT id FROM gateway_credentials WHERE tenant_id = ? AND gateway = ? LIMIT 1`,
    [tenantId, id]
  );
  if (!existing) {
    throw AppError.notFound("GATEWAY_CREDENTIALS_NOT_FOUND", "This gateway has no credentials to rotate");
  }
  return saveGatewayCredentialsDB(tenantId, id, credentials, mode);
}

/**
 * Delete the credentials of a gateway.
 * @param {number} tenantId
 * @param {string} gateway
 */
async function deleteGatewayCredentialsDB(tenantId, gateway) {
  const id = String(gateway || "").toLowerCase();
  const result = await query(
    `DELETE FROM gateway_credentials WHERE tenant_id = ? AND gateway = ?`,
    [tenantId, id]
  );
  return { deleted: true, gateway: id };
}

/* -------------------------------------------------------------------------- */
/* Connection test                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Test the credentials of a gateway.
 *
 * The check runs against the SANDBOX endpoint of the provider whenever the
 * credentials are in sandbox mode, so a test never touches a live account.
 *
 * @param {number} tenantId
 * @param {string} gateway
 * @returns {Promise<{ok:boolean, gateway:string, mode:string, message:string}>}
 */
async function testGatewayConnectionDB(tenantId, gateway) {
  const id = String(gateway || "").toLowerCase();
  const definition = getGatewayDefinition(id);
  if (!definition) throw AppError.badRequest("UNKNOWN_GATEWAY", `Unknown gateway "${gateway}"`);

  if (!definition.requires_credentials) {
    return {
      ok: true,
      gateway: id,
      mode: "sandbox",
      message: `${definition.label} does not need any credentials — it is always available.`,
    };
  }

  const record = await readGatewayCredentials(tenantId, id);
  if (!record) {
    return {
      ok: false,
      gateway: id,
      mode: record ? record.mode : "sandbox",
      message: `No ${definition.label} credentials are configured for this tenant.`,
    };
  }

  const mode = record.mode === "live" ? "live" : "sandbox";
  const creds = record.credentials || {};

  try {
    switch (id) {
      case "stripe": {
        const auth = Buffer.from(`${creds.secret_key}:`).toString("base64");
        const response = await fetch("https://api.stripe.com/v1/account", {
          headers: { Authorization: `Basic ${auth}` },
        });
        if (!response.ok) {
          return { ok: false, gateway: id, mode, message: `Stripe rejected the credentials (HTTP ${response.status}).` };
        }
        return { ok: true, gateway: id, mode, message: "Stripe accepted the credentials." };
      }
      case "razorpay": {
        const auth = Buffer.from(`${creds.key_id}:${creds.key_secret}`).toString("base64");
        const response = await fetch("https://api.razorpay.com/v1/payments?count=1", {
          headers: { Authorization: `Basic ${auth}` },
        });
        if (!response.ok) {
          return { ok: false, gateway: id, mode, message: `Razorpay rejected the credentials (HTTP ${response.status}).` };
        }
        return { ok: true, gateway: id, mode, message: "Razorpay accepted the credentials." };
      }
      case "paypal": {
        const auth = Buffer.from(`${creds.client_id}:${creds.client_secret}`).toString("base64");
        const base = mode === "live" ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com";
        const response = await fetch(`${base}/v1/identity/oauth2/token?grant_type=client_credentials`, {
          method: "POST",
          headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/x-www-form-urlencoded" },
          body: "grant_type=client_credentials",
        });
        if (!response.ok) {
          return { ok: false, gateway: id, mode, message: `PayPal rejected the credentials (HTTP ${response.status}).` };
        }
        return { ok: true, gateway: id, mode, message: "PayPal accepted the credentials." };
      }
      case "mpesa": {
        const auth = Buffer.from(`${creds.consumer_key}:${creds.consumer_secret}`).toString("base64");
        const base = mode === "live" ? "https://api.safaricom.co.ke" : "https://sandbox.safaricom.co.ke";
        const response = await fetch(`${base}/oauth/v1/generate?grant_type=client_credentials`, {
          headers: { Authorization: `Basic ${auth}` },
        });
        if (!response.ok) {
          return { ok: false, gateway: id, mode, message: `Daraja rejected the credentials (HTTP ${response.status}).` };
        }
        return { ok: true, gateway: id, mode, message: "Daraja accepted the credentials." };
      }
      default:
        return {
          ok: true,
          gateway: id,
          mode,
          message: `${definition.label} does not expose a credential check — the credentials were stored and encrypted.`,
        };
    }
  } catch (error) {
    return {
      ok: false,
      gateway: id,
      mode,
      message: `Could not reach ${definition.label}: ${error.message}`,
    };
  }
}

/* -------------------------------------------------------------------------- */
/* Dynamic, amount bound UPI QR (Razorpay)                                     */
/* -------------------------------------------------------------------------- */

/**
 * Make sure the QR quotes the amount that is really due.
 *
 * @param {number} amountMinor the amount the QR must quote
 * @param {number|null} dueMinor the amount that is still due (invoice balance)
 * @returns {number} the amount to quote
 */
function assertQrAmount(amountMinor, dueMinor = null) {
  const amount = Math.round(Number(amountMinor) || 0);
  if (!Number.isInteger(amount) || amount <= 0) {
    throw AppError.badRequest("INVALID_AMOUNT", "The QR amount must be a positive integer in minor units");
  }
  if (dueMinor !== null && dueMinor !== undefined) {
    const due = Math.round(Number(dueMinor) || 0);
    if (amount > due) {
      throw AppError.badRequest(
        "QR_AMOUNT_EXCEEDS_DUE",
        "The QR may not quote more than the amount that is due"
      );
    }
  }
  return amount;
}

/**
 * The amount that is still due on an invoice (in minor units).
 * @param {number} tenantId
 * @param {number} invoiceId
 * @returns {Promise<number>}
 */
async function getAmountDueMinor(tenantId, invoiceId) {
  const row = await queryOne(
    `SELECT i.total AS total,
            COALESCE(SUM(CASE WHEN p.status IN ('captured','settled','authorized') THEN p.amount ELSE 0 END), 0) AS paid
       FROM invoices i
       LEFT JOIN payments p ON p.invoice_id = i.id AND p.tenant_id = i.tenant_id
      WHERE i.id = ? AND i.tenant_id = ?
      GROUP BY i.id`,
    [invoiceId, tenantId]
  );
  if (!row) throw AppError.notFound("INVOICE_NOT_FOUND", "Invoice not found");
  const total = Math.round(Number(row.total || 0) * 100);
  const paid = Math.round(Number(row.paid || 0) * 100);
  return Math.max(0, total - paid);
}

/**
 * Create a dynamic UPI QR that quotes an exact amount.
 *
 * The QR is created through the Razorpay QR API (re-using the Razorpay
 * driver of A3 — no second abstraction is built here). The amount that is
 * quoted is the amount that is really due: a split share when one is given,
 * otherwise the open invoice balance. It is never the full balance of the
 * order when a part of it is being settled.
 *
 * @param {number} tenantId
 * @param {{amountMinor?:number, invoiceId?:number, splitShareMinor?:number, currency?:string, reference?:string, description?:string, paymentId?:number, orderId?:number, expiresAt?:string|null}} params
 * @returns {Promise<object>}
 */
async function createUpiQrCodeDB(tenantId, params = {}) {
  const {
    amountMinor = null,
    invoiceId = null,
    splitShareMinor = null,
    currency = "INR",
    reference = null,
    description = null,
    paymentId = null,
    orderId = null,
    expiresAt = null,
  } = params;

  let dueMinor = null;
  if (invoiceId) dueMinor = await getAmountDueMinor(tenantId, invoiceId);

  const requested =
    splitShareMinor !== null && splitShareMinor !== undefined
      ? Math.round(Number(splitShareMinor))
      : amountMinor !== null && amountMinor !== undefined
      ? Math.round(Number(amountMinor))
      : dueMinor;

  if (requested === null || requested === undefined) {
    throw AppError.badRequest("INVALID_AMOUNT", "An amount (or an invoice) is required to create a QR code");
  }

  const quoted = assertQrAmount(requested, dueMinor);

  const record = await readGatewayCredentials(tenantId, "razorpay");
  if (!record || !record.is_active) {
    throw AppError.badRequest(
      "GATEWAY_CREDENTIALS_MISSING",
      "Razorpay credentials are not configured for this tenant"
    );
  }

  // eslint-disable-next-line global-require, import/no-dynamic-require
  const { RazorpayProvider } = require("./payment_provider.razorpay");
  const provider = new RazorpayProvider({
    keyId: record.credentials.key_id || "",
    keySecret: record.credentials.key_secret || "",
    webhookSecret: record.credentials.webhook_secret || "",
    mode: record.mode,
  });

  const payload = await provider.request("POST", "/v1/qr_codes", {
    type: "upi_qr",
    name: description || "RestroPro payment",
    usage: "single_use",
    fixed_amount: true,
    amount: quoted,
    description: description || "Payment for your order",
    reference_id: reference || `qr_${Date.now()}`,
  });

  const qrId = payload?.id;
  if (!qrId) {
    throw AppError.unprocessable("GATEWAY_ERROR", "Razorpay did not return a QR code");
  }

  const [inserted] = await query(
    `INSERT INTO gateway_qr_codes
       (tenant_id, gateway, gateway_qr_id, payment_id, invoice_id, order_id, amount, currency,
        qr_image_url, status, expires_at)
     VALUES (?, 'razorpay', ?, ?, ?, ?, ?, ?, ?, 'created', ?)`,
    [
      tenantId,
      qrId,
      paymentId,
      invoiceId,
      orderId,
      quoted / 100,
      currency,
      payload?.image_url || null,
      expiresAt,
    ]
  );

  return {
    id: inserted.insertId,
    qr_id: qrId,
    gateway: "razorpay",
    image_url: payload?.image_url || null,
    amount_minor: quoted,
    amount: quoted / 100,
    currency,
    status: "created",
    expires_at: expiresAt,
    sandbox: record.mode !== "live",
    notice:
      record.mode === "live"
        ? "The QR quotes the exact amount that is due."
        : "SANDBOX: the QR was created against the Razorpay sandbox — no real money will be collected.",
  };
}

/**
 * Reconcile a captured payment against the QR that was shown to the guest.
 *
 * A mismatch is FLAGGED, never accepted.
 *
 * @param {{amountMinor:number, qrAmountMinor:number}} params
 * @returns {{matched:boolean, expected_minor:number, received_minor:number, difference_minor:number}}
 */
function reconcileQrAmount({ amountMinor, qrAmountMinor }) {
  const expected = Math.round(Number(qrAmountMinor) || 0);
  const received = Math.round(Number(amountMinor) || 0);
  return {
    matched: expected === received,
    expected_minor: expected,
    received_minor: received,
    difference_minor: received - expected,
  };
}

/**
 * Flag (or clear) the QR row after a payment was captured.
 * @param {number} tenantId
 * @param {string} qrId
 * @param {object} reconciliation
 */
async function markQrResultDB(tenantId, qrId, reconciliation) {
  const status = reconciliation.matched ? "paid" : "mismatched";
  await query(
    `UPDATE gateway_qr_codes
        SET status = ?, updated_at = NOW()
      WHERE tenant_id = ? AND gateway_qr_id = ?`,
    [status, tenantId, qrId]
  );
  return { qr_id: qrId, status, ...reconciliation };
}

module.exports = {
  DEFAULT_TOLERANCE_SECONDS,
  SANDBOX_NOTICE,
  GATEWAYS,
  GATEWAY_IDS,
  SandboxProvider,
  CashProvider,
  timingSafeEqualStr,
  parseSignatureHeader,
  isFreshTimestamp,
  verifyHmacSignature,
  getGatewayDefinition,
  buildProvider,
  decryptCredentials,
  readGatewayCredentials,
  listGatewayCredentialsDB,
  listGatewaysDB,
  validateCredentialPayload,
  saveGatewayCredentialsDB,
  rotateGatewayCredentialsDB,
  deleteGatewayCredentialsDB,
  testGatewayConnectionDB,
  assertQrAmount,
  getAmountDueMinor,
  createUpiQrCodeDB,
  reconcileQrAmount,
  markQrResultDB,
};
