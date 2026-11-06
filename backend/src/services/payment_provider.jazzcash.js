/**
 * JazzCash payment provider (hosted redirect checkout + HMAC verification).
 *
 * The driver implements the platform provider contract:
 *
 *   createIntent({ amountMinor, currency, email, reference })
 *   capture(intentId, amountMinor)
 *   verifyWebhook({ rawBody, signature, timestamp })
 *   verifyResponse(fields)          -> HMAC verification of a checkout response
 *   refund(intentId, amountMinor)
 *   settle(intentId)
 *
 * HONESTY RULE
 * ------------
 * JazzCash is a hosted redirect: the guest leaves the POS, pays on the
 * JazzCash page and comes back. Creating the order therefore returns
 * `initiated`. The payment becomes `captured` only when JazzCash returns a
 * result whose HMAC verifies and whose status is a successful one.
 */

const { AppError } = require("../utils/errors");
const money = require("../utils/money");

const LIVE_BASE_URL = "https://payments.jazzcash.com.pk/merchant/gateway/orders";
const SANDBOX_BASE_URL = "https://sandbox.jazzcash.com.pk/merchant/gateway/orders";
const DEFAULT_TIMEOUT_MS = 20000;
const DEFAULT_TOLERANCE_SECONDS = 300;

/** JazzCash transaction statuses that mean the money moved. */
const SUCCESS_STATUSES = ["1", "COMPLETED", "COMPLETED_SUCCESSFULLY"];

class JazzCashProvider {
  /**
   * @param {{merchantId?:string, merchantPassword?:string, merchantIntegritySalt?:string,
   *          username?:string, password?:string, appKey?:string, webhookSecret?:string,
   *          mode?:string, baseUrl?:string, toleranceSeconds?:number}} config
   */
  constructor({
    merchantId = "",
    merchantPassword = "",
    merchantIntegritySalt = "",
    username = "",
    password = "",
    appKey = "",
    webhookSecret = "",
    mode = "sandbox",
    baseUrl = null,
    toleranceSeconds = DEFAULT_TOLERANCE_SECONDS,
  } = {}) {
    this.name = "jazzcash";
    this.merchantId = merchantId;
    this.merchantPassword = merchantPassword || password;
    this.merchantIntegritySalt = merchantIntegritySalt || appKey;
    this.username = username;
    this.password = password || merchantPassword;
    this.appKey = appKey;
    this.webhookSecret = webhookSecret || merchantIntegritySalt;
    this.mode = mode === "live" ? "live" : "sandbox";
    this.isSandbox = this.mode !== "live";
    this.baseUrl = baseUrl || (this.isSandbox ? SANDBOX_BASE_URL : LIVE_BASE_URL);
    this.toleranceSeconds = Number(toleranceSeconds) || DEFAULT_TOLERANCE_SECONDS;
  }

  /** The JazzCash Authorization header value. */
  authorizationHeader() {
    const raw = `${this.merchantPassword}:${this.merchantIntegritySalt}`;
    return `Basic ${Buffer.from(raw, "utf8").toString("base64")}`;
  }

  /**
   * Authenticated call against the JazzCash merchant gateway.
   * @param {string} method
   * @param {string} path
   * @param {object|null} body
   */
  async request(method, path, body = null) {
    if (!this.merchantId || !this.merchantPassword) {
      throw AppError.unprocessable(
        "GATEWAY_CREDENTIALS_MISSING",
        "The JazzCash merchant id / password are not configured for this tenant"
      );
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
    const url = path.startsWith("http") ? path : `${this.baseUrl}${path}`;

    try {
      const response = await fetch(url, {
        method,
        headers: {
          Authorization: this.authorizationHeader(),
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
        const description = payload?.message || `JazzCash request failed (${response.status})`;
        throw AppError.paymentRequired("GATEWAY_ERROR", description);
      }
      return payload;
    } catch (error) {
      if (error.status) throw error;
      if (error.name === "AbortError") {
        throw AppError.unprocessable("GATEWAY_TIMEOUT", "JazzCash did not respond in time");
      }
      throw AppError.unprocessable("GATEWAY_UNREACHABLE", "Could not reach JazzCash");
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Create a hosted checkout order.
   * @param {{amountMinor:number, currency?:string, email?:string|null, reference?:string|null, description?:string|null, returnUrl?:string|null}} params
   */
  async createIntent({ amountMinor, currency = "PKR", email = null, reference = null, description = null, returnUrl = null } = {}) {
    const amount = Number(amountMinor);
    if (!Number.isInteger(amount) || amount <= 0) {
      throw AppError.badRequest("INVALID_AMOUNT", "Payment amount must be a positive integer in minor units");
    }

    const payload = await this.request("POST", "", {
      merchant_id: this.merchantId,
      username: this.username || this.merchantId,
      password: this.merchantPassword,
      txn_currency: String(currency || "PKR").toUpperCase(),
      txn_amount: money.toMajor(amount, currency).toFixed(2),
      txn_desc: description || "RestroPro order",
      txn_ref: reference || `INV-${Date.now()}`,
      txn_datetime: new Date().toISOString(),
      return_url: returnUrl || "",
      email: email || "",
      integration_type: "redirect",
    });

    return {
      intentId: payload?.orderId || payload?.txn_ref || reference,
      provider: this.name,
      sandbox: this.isSandbox,
      mode: this.mode,
      status: "initiated",
      amountMinor: amount,
      currency,
      settled: false,
      clientPayload: {
        mode: this.mode,
        order_id: payload?.orderId || null,
        redirect_url: payload?.redirectUrl || payload?.redirect_url || null,
        amount_minor: amount,
        currency,
      },
      raw: { orderId: payload?.orderId || null, status: payload?.status || null },
    };
  }

  /**
   * Build the JazzCash HMAC over the response fields.
   *
   * JazzCash signs the *sorted* `field=value` pairs of a transaction with the
   * merchant password (SHA-256, hex).
   *
   * @param {object} fields
   * @param {string} [secret]
   * @returns {string} hex digest
   */
  static buildHmac(fields, secret) {
    // eslint-disable-next-line global-require, import/no-dynamic-require
    const crypto = require("crypto");
    const payload = Object.keys(fields || {})
      .filter((key) => key !== "hmac" && fields[key] !== undefined && fields[key] !== null && fields[key] !== "")
      .sort()
      .map((key) => `${key}=${fields[key]}`)
      .join("&");
    return crypto.createHmac("sha256", String(secret || "")).update(payload, "utf8").digest("hex");
  }

  /**
   * Verify the HMAC of a JazzCash checkout response.
   * @param {object} fields
   * @returns {boolean}
   */
  verifyResponse(fields) {
    if (!fields || !fields.hmac) return false;
    if (!this.merchantPassword) return false;
    const expected = JazzCashProvider.buildHmac(fields, this.merchantPassword);
    // eslint-disable-next-line global-require, import/no-dynamic-require
    const { timingSafeEqualStr } = require("./gateway_credential.service");
    return timingSafeEqualStr(expected, String(fields.hmac));
  }

  /**
   * Capture — JazzCash reports the result of a hosted transaction through the
   * return URL. The capture is only accepted when the HMAC verifies and the
   * transaction status is a successful one.
   * @param {string} intentId
   * @param {number} amountMinor
   * @param {object} [fields] the returned transaction fields
   */
  async capture(intentId, amountMinor, fields = null) {
    const amount = Number(amountMinor);
    if (!Number.isInteger(amount) || amount <= 0) {
      throw AppError.badRequest("INVALID_AMOUNT", "Payment amount must be a positive integer in minor units");
    }
    if (!fields || Object.keys(fields).length === 0) {
      throw AppError.unprocessable(
        "GATEWAY_NOT_CAPTURED",
        "JazzCash did not return a transaction result to verify"
      );
    }
    if (!this.verifyResponse(fields)) {
      throw AppError.unprocessable("GATEWAY_SIGNATURE_INVALID", "The JazzCash response signature is not valid");
    }
    const status = String(fields.result || fields.status || "");
    if (!SUCCESS_STATUSES.includes(status)) {
      throw AppError.unprocessable(
        "GATEWAY_NOT_CAPTURED",
        `JazzCash did not capture the payment (status: ${status || "unknown"})`
      );
    }
    return {
      intentId,
      provider: this.name,
      sandbox: this.isSandbox,
      mode: this.mode,
      status: "captured",
      amountMinor: amount,
      settled: false,
      gatewayPaymentId: fields.transaction_id || null,
      raw: { result: status, transaction_id: fields.transaction_id || null },
    };
  }

  /**
   * Settle — only when the verified transaction was successful.
   * @param {string} intentId
   * @param {object} [fields]
   */
  async settle(intentId, fields = null) {
    if (!fields || !this.verifyResponse(fields)) {
      throw AppError.unprocessable("GATEWAY_NOT_SETTLED", "JazzCash has not confirmed the payment");
    }
    const status = String(fields.result || fields.status || "");
    if (!SUCCESS_STATUSES.includes(status)) {
      throw AppError.unprocessable(
        "GATEWAY_NOT_SETTLED",
        `JazzCash has not confirmed the payment (status: ${status || "unknown"})`
      );
    }
    return {
      intentId,
      provider: this.name,
      sandbox: this.isSandbox,
      mode: this.mode,
      status: "settled",
      settled: true,
      raw: { result: status },
    };
  }

  /**
   * Verify a webhook signature.
   * @param {{rawBody:string|Buffer, signature:string, timestamp?:number}} params
   * @returns {boolean}
   */
  verifyWebhook({ rawBody, signature, timestamp = null } = {}) {
    if (!this.webhookSecret) return false;
    if (!rawBody || !signature) return false;
    // eslint-disable-next-line global-require, import/no-dynamic-require
    const { verifyHmacSignature } = require("./gateway_credential.service");
    return verifyHmacSignature({
      rawBody,
      signature,
      secret: this.webhookSecret,
      timestamp,
      toleranceSeconds: this.toleranceSeconds,
    });
  }

  /* A3 compatibility aliases. */
  verifyWebhookSignature(params = {}) {
    return this.verifyWebhook(params);
  }

  createPaymentIntent(params = {}) {
    return this.createIntent(params);
  }

  capturePayment(intentId, amountMinor, fields) {
    return this.capture(intentId, amountMinor, fields);
  }

  settlePayment(intentId, fields) {
    return this.settle(intentId, fields);
  }

  /**
   * Refund a JazzCash transaction.
   * @param {string} intentId
   * @param {number} amountMinor
   */
  async refund(intentId, amountMinor) {
    const amount = Number(amountMinor);
    if (!Number.isInteger(amount) || amount <= 0) {
      throw AppError.badRequest("INVALID_AMOUNT", "Refund amount must be a positive integer in minor units");
    }
    if (!intentId) {
      throw AppError.badRequest("INVALID_INTENT", "A JazzCash transaction id is required");
    }
    const payload = await this.request("POST", "/refunds", {
      merchant_id: this.merchantId,
      username: this.username || this.merchantId,
      password: this.merchantPassword,
      txn_ref: intentId,
      txn_amount: money.toMajor(amount, "PKR").toFixed(2),
    });
    return {
      intentId,
      provider: this.name,
      sandbox: this.isSandbox,
      mode: this.mode,
      status: "refunded",
      amountMinor: amount,
      refundId: payload?.transaction_id || null,
      raw: { transaction_id: payload?.transaction_id || null, status: payload?.status || null },
    };
  }
}

module.exports = {
  JazzCashProvider,
  LIVE_BASE_URL,
  SANDBOX_BASE_URL,
  SUCCESS_STATUSES,
  DEFAULT_TOLERANCE_SECONDS,
};
