/**
 * Razorpay payment provider.
 *
 * Builds a REAL Razorpay order through the Razorpay HTTP API using the
 * per-tenant credentials stored in `gateway_credentials` (encrypted with
 * `src/utils/crypto.js`), and verifies webhook signatures with HMAC-SHA256.
 *
 * Razorpay amounts are expressed in the smallest currency unit (paise), which
 * is exactly the minor-unit representation used across RestroPro.
 */

const crypto = require("crypto");
const { AppError } = require("../utils/errors");
const credentialCrypto = require("../utils/crypto");
const legacyCrypto = require("../utils/encryption");
const { DEFAULT_TOLERANCE_SECONDS, isFreshTimestamp } = require("./gateway_credential/pure");

const RAZORPAY_API_BASE = "https://api.razorpay.com";
const DEFAULT_TIMEOUT_MS = 15000;

/**
 * Decrypt a `gateway_credentials.credentials` payload.
 *
 * Supports the AES-256-GCM envelope produced by `src/utils/crypto.js`
 * (`{ iv, content, tag }` serialised as JSON) and the legacy
 * `iv:ciphertext` envelope produced by `src/utils/encryption.js`.
 *
 * @param {string|object} raw
 * @returns {object|null}
 */
function loadCredentials(raw) {
  if (!raw) return null;

  let parsed = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      parsed = raw;
    }
  }

  if (parsed && typeof parsed === "object" && parsed.iv && parsed.content && parsed.tag) {
    try {
      const plaintext = credentialCrypto.decrypt(parsed);
      return JSON.parse(plaintext);
    } catch (error) {
      console.error("[razorpay] could not decrypt credentials:", error.message);
      return null;
    }
  }

  if (typeof parsed === "string" && parsed.includes(":")) {
    try {
      const plaintext = legacyCrypto.decrypt(parsed);
      return JSON.parse(plaintext);
    } catch (error) {
      return null;
    }
  }

  return null;
}

/**
 * Constant time comparison of two hex strings.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function timingSafeEqualHex(a, b) {
  const left = Buffer.from(String(a || ""), "utf8");
  const right = Buffer.from(String(b || ""), "utf8");
  if (left.length !== right.length || left.length === 0) return false;
  return crypto.timingSafeEqual(left, right);
}

/**
 * Read the event time Razorpay embeds in the signed webhook body.
 *
 * Razorpay signs the raw body only (there is no Stripe-style `t=` prefix), but
 * every real event carries a top-level `created_at` in epoch seconds. Since the
 * entire body is HMAC-signed, an attacker cannot alter it, so it is a reliable
 * basis for a freshness check without changing Razorpay's signing scheme.
 *
 * @param {string|Buffer} candidate
 * @returns {number|null}
 */
function extractCreatedAt(candidate) {
  try {
    const text = Buffer.isBuffer(candidate) ? candidate.toString("utf8") : String(candidate);
    const parsed = JSON.parse(text);
    const value = parsed && parsed.created_at;
    if (value === undefined || value === null || value === "") return null;
    const asNumber = Number(value);
    if (Number.isFinite(asNumber)) return asNumber;
    const asDate = Date.parse(String(value));
    return Number.isFinite(asDate) ? asDate / 1000 : null;
  } catch (error) {
    return null;
  }
}

class RazorpayProvider {
  /**
   * @param {{keyId:string, keySecret:string, webhookSecret?:string, mode?:string}} config
   */
  constructor({ keyId, keySecret, webhookSecret = "", mode = "sandbox" } = {}) {
    this.name = "razorpay";
    this.keyId = keyId;
    this.keySecret = keySecret;
    this.webhookSecret = webhookSecret;
    this.mode = mode === "live" ? "live" : "sandbox";
    this.isSandbox = this.mode !== "live";
    this.baseUrl = RAZORPAY_API_BASE;
  }

  /**
   * Authenticated HTTP call against the Razorpay API.
   * @param {string} method
   * @param {string} path
   * @param {object|null} body
   */
  async request(method, path, body = null) {
    const auth = Buffer.from(`${this.keyId}:${this.keySecret}`).toString("base64");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);

    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Basic ${auth}`,
          "Content-Type": "application/json",
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      const text = await response.text();
      let payload = null;
      try {
        payload = text ? JSON.parse(text) : null;
      } catch (error) {
        payload = { raw: text };
      }

      if (!response.ok) {
        const description =
          payload?.error?.description || payload?.message || `Razorpay request failed (${response.status})`;
        throw AppError.paymentRequired("GATEWAY_ERROR", description);
      }

      return payload;
    } catch (error) {
      if (error.status) throw error;
      if (error.name === "AbortError") {
        throw AppError.unprocessable("GATEWAY_TIMEOUT", "The payment gateway did not respond in time");
      }
      throw AppError.unprocessable("GATEWAY_UNREACHABLE", "Could not reach the payment gateway");
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Create a real Razorpay order (the payment intent).
   * @param {{amountMinor:number, currency?:string, receipt?:string|null, notes?:object|null}} params
   */
  async createPaymentIntent({ amountMinor, currency = "INR", receipt = null, notes = null } = {}) {
    const amount = Number(amountMinor);
    if (!Number.isInteger(amount) || amount <= 0) {
      throw AppError.badRequest("INVALID_AMOUNT", "Payment amount must be a positive integer in minor units");
    }

    const payload = await this.request("POST", "/v1/orders", {
      amount,
      currency,
      receipt: receipt || undefined,
      notes: notes || undefined,
    });

    return {
      intentId: payload?.id,
      provider: this.name,
      sandbox: this.isSandbox,
      status: "initiated",
      amountMinor: amount,
      currency,
      clientPayload: {
        key_id: this.keyId,
        order_id: payload?.id,
        amount,
        currency,
        mode: this.mode,
      },
      raw: payload,
    };
  }

  /**
   * Capture a Razorpay payment.
   * @param {string} intentId
   * @param {number} amountMinor
   */
  async capturePayment(intentId, amountMinor) {
    const amount = Number(amountMinor);
    const payload = await this.request(
      "POST",
      `/v1/payments/${encodeURIComponent(intentId)}/capture`,
      { amount }
    );

    return {
      intentId,
      provider: this.name,
      sandbox: this.isSandbox,
      status: "captured",
      amountMinor: amount,
      settled: false,
      raw: payload,
    };
  }

  /**
   * Razorpay confirms the money itself — a captured payment is final.
   * @param {string} intentId
   */
  async settlePayment(intentId) {
    return {
      intentId,
      provider: this.name,
      sandbox: this.isSandbox,
      status: "settled",
      settled: true,
    };
  }

  /**
   * Verify the `x-razorpay-signature` header of a webhook.
   *
   * `rawBody` may be a single body or a list of candidate encodings (the app
   * parses JSON globally, so the exact bytes are not always available).
   *
   * Razorpay signs the body without a timestamp prefix, so a freshness check
   * uses the signed `created_at` field when the event carries one. A captured
   * webhook replayed later has a stale created_at and is rejected. Bodies that
   * genuinely carry no event time keep the legacy body-only verification.
   *
   * @param {{rawBody:string|Buffer|Array, signature:string, toleranceSeconds?:number}} params
   * @returns {boolean}
   */
  verifyWebhookSignature({ rawBody, signature, toleranceSeconds = DEFAULT_TOLERANCE_SECONDS } = {}) {
    if (!this.webhookSecret) return false;
    if (!rawBody || !signature) return false;

    const candidates = Array.isArray(rawBody) ? rawBody : [rawBody];
    const expectedSignature = String(signature);

    for (const candidate of candidates) {
      if (!candidate) continue;
      const payload = Buffer.isBuffer(candidate) ? candidate : Buffer.from(String(candidate));
      const expected = crypto.createHmac("sha256", this.webhookSecret).update(payload).digest("hex");
      if (!timingSafeEqualHex(expected, expectedSignature)) continue;

      // Check freshness on the exact bytes that produced the valid HMAC so a
      // fresh created_at in one candidate cannot mask a signed stale body.
      const createdAt = extractCreatedAt(candidate);
      if (createdAt !== null && !isFreshTimestamp(createdAt, toleranceSeconds)) return false;
      return true;
    }

    return false;
  }

  /**
   * Refund a captured payment.
   * @param {string} intentId
   * @param {number} amountMinor
   */
  async refund(intentId, amountMinor) {
    const amount = Number(amountMinor);
    const payload = await this.request("POST", `/v1/payments/${encodeURIComponent(intentId)}/refund`, {
      amount,
    });
    return {
      intentId,
      provider: this.name,
      sandbox: this.isSandbox,
      status: "refunded",
      amountMinor: amount,
      raw: payload,
    };
  }
}

module.exports = {
  RazorpayProvider,
  loadCredentials,
  timingSafeEqualHex,
  RAZORPAY_API_BASE,
};
