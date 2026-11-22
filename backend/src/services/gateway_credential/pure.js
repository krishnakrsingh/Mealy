/**
 * Gateway credential pure helpers/constants - extracted verbatim, no DB access.
 */
const crypto = require("crypto");
const { AppError } = require("../../utils/errors");

/** Default freshness window for a webhook signature (seconds). */
const DEFAULT_TOLERANCE_SECONDS = 300;

/** The notice that is attached to every sandbox result. */
const SANDBOX_NOTICE =
  "SANDBOX — this is a simulated payment. No real money was taken and no funds were settled.";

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
 * The signed payload is always `${timestamp}.${rawBody}` (the Stripe scheme).
 * A timestamp is MANDATORY: a signature without one is rejected rather than
 * falling back to a body-only HMAC, which could be replayed indefinitely. The
 * comparison is constant time and a timestamp outside the freshness window is
 * always rejected.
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

  // A missing timestamp is a hard failure, not an opt-out of replay protection.
  // Without this, a captured body-only signature could be replayed forever.
  if (effectiveTimestamp === null || !isFreshTimestamp(effectiveTimestamp, toleranceSeconds, now)) {
    return false;
  }

  const signedPayload = Buffer.concat([Buffer.from(`${effectiveTimestamp}.`, "utf8"), body]);

  const expectedHex = crypto.createHmac("sha256", secret).update(signedPayload).digest("hex");
  const expectedBase64 = crypto.createHmac("sha256", secret).update(signedPayload).digest("base64");

  for (const candidate of candidates) {
    if (timingSafeEqualStr(expectedHex, candidate)) return true;
    if (timingSafeEqualStr(expectedBase64, candidate)) return true;
  }
  return false;
}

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

module.exports = { DEFAULT_TOLERANCE_SECONDS, SANDBOX_NOTICE, timingSafeEqualStr, parseSignatureHeader, isFreshTimestamp, verifyHmacSignature, GATEWAYS, GATEWAY_IDS, getGatewayDefinition, SandboxProvider, CashProvider, pick, validateCredentialPayload, assertQrAmount, reconcileQrAmount };
