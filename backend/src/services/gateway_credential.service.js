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

/* -------------------------------------------------------------------------- */
/* Pure helpers/constants — in gateway_credential/pure.js                      */
/* -------------------------------------------------------------------------- */

const { DEFAULT_TOLERANCE_SECONDS, SANDBOX_NOTICE, timingSafeEqualStr, parseSignatureHeader, isFreshTimestamp, verifyHmacSignature, GATEWAYS, GATEWAY_IDS, getGatewayDefinition, SandboxProvider, CashProvider, pick, validateCredentialPayload, assertQrAmount, reconcileQrAmount } = require("./gateway_credential/pure");

/* -------------------------------------------------------------------------- */
/* The gateway catalogue (pure in gateway_credential/pure.js)                  */
/* -------------------------------------------------------------------------- */

/* GATEWAYS catalogue + getGatewayDefinition are pure — in gateway_credential/pure.js */

/* -------------------------------------------------------------------------- */
/* Sandbox + cash drivers                                                      */
/* -------------------------------------------------------------------------- */

/* SandboxProvider — pure, in gateway_credential/pure.js */

/* CashProvider — pure, in gateway_credential/pure.js */

/* -------------------------------------------------------------------------- */
/* The provider factory                                                        */
/* -------------------------------------------------------------------------- */

/* pick is pure — in gateway_credential/pure.js */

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

/** AAD binding a credential blob to its tenant + gateway (SEC-06). */
function credentialAad(tenantId, gateway) {
  return credentialCrypto.buildCredentialAad(tenantId, gateway);
}

/**
 * Decrypt a `gateway_credentials.credentials` payload into an object.
 * @param {string|object} raw
 * @param {string|object} [aad] context the blob was encrypted with
 * @returns {object|null}
 */
function decryptCredentials(raw, aad) {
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
    const plaintext = credentialCrypto.decrypt(parsed, aad);
    return JSON.parse(plaintext);
  } catch (error) {
    // Legacy rows were encrypted without AAD; keep them readable until they
    // are re-encrypted. AAD-bound ciphertexts still fail closed (no fallback
    // can make a swapped secret decrypt successfully).
    if (aad) {
      try {
        const plaintext = credentialCrypto.decrypt(parsed);
        return JSON.parse(plaintext);
      } catch (legacyError) {
        return null;
      }
    }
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
  const credentials = decryptCredentials(row.credentials, credentialAad(tenantId, gateway));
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
    const credentials = decryptCredentials(row.credentials, credentialAad(tenantId, row.gateway)) || {};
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

/* validateCredentialPayload is pure — in gateway_credential/pure.js */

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

  const encrypted = credentialCrypto.encryptCredential(
    JSON.stringify(normalised),
    credentialAad(tenantId, id)
  );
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

/* assertQrAmount is pure — in gateway_credential/pure.js */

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

/* reconcileQrAmount is pure — in gateway_credential/pure.js */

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
