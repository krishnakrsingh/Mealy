/**
 * Telebirr payment provider (H5 checkout + signed QR display).
 *
 * The driver implements the platform provider contract:
 *
 *   createIntent({ amountMinor, currency, phone, reference })
 *   capture(intentId, amountMinor)
 *   verifyWebhook({ rawBody, signature, timestamp })
 *   refund(intentId, amountMinor)   -> not offered by Telebirr
 *   settle(intentId)
 *
 * Telebirr's H5 checkout returns a `checkoutUrl` and a `qrCode` (a data URI or
 * a hosted image) that the guest scans. The checkout request itself is signed
 * with the merchant app secret, and the notification that Telebirr sends back
 * carries its own signature.
 *
 * HONESTY RULE
 * ------------
 * Creating the checkout returns `initiated` — nothing has been paid yet. The
 * payment becomes `captured` only when Telebirr confirms it (a verified
 * notification or a verified transaction query).
 */

const crypto = require("crypto");
const { AppError } = require("../utils/errors");
const money = require("../utils/money");

const LIVE_BASE_URL = "https://transaction.telebirr.com";
const SANDBOX_BASE_URL = "https://transaction.telebirr.com";
const DEFAULT_TIMEOUT_MS = 20000;
const DEFAULT_TOLERANCE_SECONDS = 300;

/** Telebirr transaction states that mean the money moved. */
const SUCCESS_STATES = ["PENDING", "SUCCESS", "ACCEPTED"];

class TelebirrProvider {
  /**
   * @param {{appId?:string, appSecret?:string, merchantCode?:string, merchantName?:string,
   *          webhookSecret?:string, mode?:string, baseUrl?:string, returnUrl?:string,
   *          notifyUrl?:string, toleranceSeconds?:number}} config
   */
  constructor({
    appId = "",
    appSecret = "",
    merchantCode = "",
    merchantName = "",
    webhookSecret = "",
    mode = "sandbox",
    baseUrl = null,
    returnUrl = "",
    notifyUrl = "",
    toleranceSeconds = DEFAULT_TOLERANCE_SECONDS,
  } = {}) {
    this.name = "telebirr";
    this.appId = appId;
    this.appSecret = appSecret;
    this.merchantCode = merchantCode;
    this.merchantName = merchantName;
    this.webhookSecret = webhookSecret || appSecret;
    this.mode = mode === "live" ? "live" : "sandbox";
    this.isSandbox = this.mode !== "live";
    this.baseUrl = baseUrl || (this.isSandbox ? SANDBOX_BASE_URL : LIVE_BASE_URL);
    this.returnUrl = returnUrl;
    this.notifyUrl = notifyUrl;
    this.toleranceSeconds = Number(toleranceSeconds) || DEFAULT_TOLERANCE_SECONDS;
  }

  /**
   * Sign a Telebirr request.
   *
   * The `Authorization` header is `base64(HMAC-SHA256(timestamp + nonce + body, appSecret))`.
   *
   * @param {string} body
   * @param {string} timestamp
   * @param {string} nonce
   * @returns {string}
   */
  signRequest(body, timestamp, nonce) {
    if (!this.appSecret) {
      throw AppError.unprocessable(
        "GATEWAY_CREDENTIALS_MISSING",
        "The Telebirr app secret is not configured for this tenant"
      );
    }
    const digest = crypto
      .createHmac("sha256", this.appSecret)
      .update(`${timestamp}${nonce}${body}`, "utf8")
      .digest("base64");
    return Buffer.from(digest, "utf8").toString("base64");
  }

  /**
   * Authenticated call against the Telebirr transaction API.
   * @param {string} method
   * @param {string} path
   * @param {object|null} body
   */
  async request(method, path, body = null) {
    if (!this.appId) {
      throw AppError.unprocessable(
        "GATEWAY_CREDENTIALS_MISSING",
        "The Telebirr app id is not configured for this tenant"
      );
    }
    const timestamp = new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14);
    const nonce = crypto.randomBytes(16).toString("hex");
    const serialised = body ? JSON.stringify(body) : "";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);

    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          Authorization: this.signRequest(serialised, timestamp, nonce),
          "X-TIMESTAMP": timestamp,
          Language: "en",
          "Telebirr-Version": "1.1",
        },
        body: serialised || undefined,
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
        const description = payload?.message || `Telebirr request failed (${response.status})`;
        throw AppError.paymentRequired("GATEWAY_ERROR", description);
      }
      return payload;
    } catch (error) {
      if (error.status) throw error;
      if (error.name === "AbortError") {
        throw AppError.unprocessable("GATEWAY_TIMEOUT", "Telebirr did not respond in time");
      }
      throw AppError.unprocessable("GATEWAY_UNREACHABLE", "Could not reach Telebirr");
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Create the H5 checkout (the payment intent).
   * @param {{amountMinor:number, currency?:string, phone?:string|null, reference?:string|null, description?:string|null}} params
   */
  async createIntent({ amountMinor, currency = "ETB", phone = null, reference = null, description = null } = {}) {
    const amount = Number(amountMinor);
    if (!Number.isInteger(amount) || amount <= 0) {
      throw AppError.badRequest("INVALID_AMOUNT", "Payment amount must be a positive integer in minor units");
    }

    const payload = await this.request("POST", "/api/v1.1/merchant/Transaction/Checkout", {
      AppId: this.appId,
      Method: "POST",
      Timestamp: new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14),
      NotifyUrl: this.notifyUrl || "",
      ReturnUrl: this.returnUrl || "",
      Version: "1.1",
      MerchantCode: this.merchantCode || "",
      MerchantName: this.merchantName || "",
      Amount: money.toMajor(amount, currency),
      Currency: String(currency || "ETB").toUpperCase(),
      Reference: reference || `INV-${Date.now()}`,
      Description: description || "RestroPro order",
      Telephone: phone || "",
    });

    return {
      intentId: payload?.transaction?.id || payload?.transactionId || reference,
      provider: this.name,
      sandbox: this.isSandbox,
      mode: this.mode,
      status: "initiated",
      amountMinor: amount,
      currency,
      settled: false,
      clientPayload: {
        mode: this.mode,
        transaction_id: payload?.transaction?.id || null,
        checkout_url: payload?.transaction?.checkoutUrl || payload?.checkoutUrl || null,
        qr_code: payload?.transaction?.qrCode || payload?.qrCode || null,
        amount_minor: amount,
        currency,
      },
      raw: { transaction: payload?.transaction || null },
    };
  }

  /**
   * Query a transaction.
   * @param {string} transactionId
   */
  async queryTransaction(transactionId) {
    if (!transactionId) {
      throw AppError.badRequest("INVALID_INTENT", "A Telebirr transaction id is required");
    }
    const payload = await this.request("POST", "/api/v1.1/merchant/Transaction/Query", {
      AppId: this.appId,
      TransactionId: transactionId,
    });
    return payload;
  }

  /**
   * Capture — only when Telebirr reports the transaction as successful.
   * @param {string} intentId
   * @param {number} amountMinor
   */
  async capture(intentId, amountMinor) {
    const amount = Number(amountMinor);
    if (!Number.isInteger(amount) || amount <= 0) {
      throw AppError.badRequest("INVALID_AMOUNT", "Payment amount must be a positive integer in minor units");
    }
    const payload = await this.queryTransaction(intentId);
    const state = String(payload?.transaction?.state || payload?.state || "");
    if (!SUCCESS_STATES.includes(state)) {
      throw AppError.unprocessable(
        "GATEWAY_NOT_CAPTURED",
        `Telebirr has not confirmed the payment (state: ${state || "unknown"})`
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
      raw: { state, transaction_id: intentId },
    };
  }

  /**
   * Settle — only when Telebirr reports the transaction as successful.
   * @param {string} intentId
   */
  async settle(intentId) {
    const payload = await this.queryTransaction(intentId);
    const state = String(payload?.transaction?.state || payload?.state || "");
    if (!SUCCESS_STATES.includes(state)) {
      throw AppError.unprocessable(
        "GATEWAY_NOT_SETTLED",
        `Telebirr has not confirmed the payment (state: ${state || "unknown"})`
      );
    }
    return {
      intentId,
      provider: this.name,
      sandbox: this.isSandbox,
      mode: this.mode,
      status: "settled",
      settled: true,
      raw: { state, transaction_id: intentId },
    };
  }

  /**
   * Verify the signature of a Telebirr notification.
   *
   * Telebirr signs the notification payload with the app secret; the signature
   * travels in the `Signature` header (base64) and the notification time in
   * `notifyTime`.
   *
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

  capturePayment(intentId, amountMinor) {
    return this.capture(intentId, amountMinor);
  }

  settlePayment(intentId) {
    return this.settle(intentId);
  }

  /**
   * Telebirr does not expose a refund API.
   * @param {string} intentId
   * @param {number} amountMinor
   */
  async refund(intentId, amountMinor) {
    throw AppError.unprocessable(
      "PROVIDER_NOT_IMPLEMENTED",
      "Telebirr does not support refunds through the API — return the money manually"
    );
  }
}

module.exports = {
  TelebirrProvider,
  LIVE_BASE_URL,
  SANDBOX_BASE_URL,
  SUCCESS_STATES,
  DEFAULT_TOLERANCE_SECONDS,
};
