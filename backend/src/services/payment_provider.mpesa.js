/**
 * M-Pesa payment provider (Safaricom Daraja STK Push).
 *
 * The driver implements the platform provider contract:
 *
 *   createIntent({ amountMinor, currency, phone, reference })
 *   capture(intentId, amountMinor)   -> polls the STK push result
 *   verifyWebhook({ rawBody, signature, timestamp })
 *   refund(intentId, amountMinor)     -> not offered by Daraja
 *   settle(intentId)
 *
 * HONESTY RULE
 * ------------
 * An STK push is a *prompt*: the money only moves when the customer approves it
 * on the phone. Creating the push therefore returns `initiated` and nothing
 * more. The payment becomes `captured` only when the Daraja query endpoint
 * answers `ResultCode = 0`.
 */

const { AppError } = require("../utils/errors");
const money = require("../utils/money");

const LIVE_BASE_URL = "https://api.safaricom.co.ke";
const SANDBOX_BASE_URL = "https://sandbox.safaricom.co.ke";
const DEFAULT_TIMEOUT_MS = 20000;
const DEFAULT_TOLERANCE_SECONDS = 300;

/** Daraja ResultCode 0 — the customer approved and the money moved. */
const RESULT_CODE_SUCCESS = 0;

class MpesaProvider {
  /**
   * @param {{consumerKey?:string, consumerSecret?:string, shortcode?:string, passkey?:string,
   *          webhookSecret?:string, mode?:string, baseUrl?:string, callbackUrl?:string,
   *          toleranceSeconds?:number}} config
   */
  constructor({
    consumerKey = "",
    consumerSecret = "",
    shortcode = "",
    passkey = "",
    webhookSecret = "",
    mode = "sandbox",
    baseUrl = null,
    callbackUrl = "",
    toleranceSeconds = DEFAULT_TOLERANCE_SECONDS,
  } = {}) {
    this.name = "mpesa";
    this.consumerKey = consumerKey;
    this.consumerSecret = consumerSecret;
    this.shortcode = shortcode;
    this.passkey = passkey;
    this.webhookSecret = webhookSecret;
    this.mode = mode === "live" ? "live" : "sandbox";
    this.isSandbox = this.mode !== "live";
    this.baseUrl = baseUrl || (this.isSandbox ? SANDBOX_BASE_URL : LIVE_BASE_URL);
    this.callbackUrl = callbackUrl;
    this.toleranceSeconds = Number(toleranceSeconds) || DEFAULT_TOLERANCE_SECONDS;
  }

  /**
   * Fetch an OAuth access token from Daraja.
   * @returns {Promise<string>}
   */
  async accessToken() {
    if (!this.consumerKey || !this.consumerSecret) {
      throw AppError.unprocessable(
        "GATEWAY_CREDENTIALS_MISSING",
        "The M-Pesa consumer key / secret are not configured for this tenant"
      );
    }
    const auth = Buffer.from(`${this.consumerKey}:${this.consumerSecret}`).toString("base64");
    const url = `${this.baseUrl}/oauth/v1/generate?grant_type=client_credentials`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);

    try {
      const response = await fetch(url, {
        method: "GET",
        headers: { Authorization: `Basic ${auth}` },
        signal: controller.signal,
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.access_token) {
        throw AppError.paymentRequired("GATEWAY_ERROR", payload?.error_description || "Could not authenticate with Daraja");
      }
      return payload.access_token;
    } catch (error) {
      if (error.status) throw error;
      if (error.name === "AbortError") {
        throw AppError.unprocessable("GATEWAY_TIMEOUT", "Daraja did not respond in time");
      }
      throw AppError.unprocessable("GATEWAY_UNREACHABLE", "Could not reach Daraja");
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Authenticated call against Daraja.
   * @param {string} method
   * @param {string} path
   * @param {object|null} body
   */
  async request(method, path, body = null) {
    const token = await this.accessToken();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);

    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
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
          payload?.error_message || payload?.error_description || `Daraja request failed (${response.status})`;
        throw AppError.paymentRequired("GATEWAY_ERROR", description);
      }
      return payload;
    } catch (error) {
      if (error.status) throw error;
      if (error.name === "AbortError") {
        throw AppError.unprocessable("GATEWAY_TIMEOUT", "Daraja did not respond in time");
      }
      throw AppError.unprocessable("GATEWAY_UNREACHABLE", "Could not reach Daraja");
    } finally {
      clearTimeout(timer);
    }
  }

  /** Normalise a Kenyan phone number to the 254XXXXXXXXX form. */
  static normalisePhone(phone) {
    const digits = String(phone || "").replace(/[^0-9]/g, "");
    if (!digits) return "";
    if (digits.startsWith("254")) return digits;
    if (digits.startsWith("0")) return `254${digits.slice(1)}`;
    if (digits.startsWith("7") && digits.length === 9) return `254${digits}`;
    return digits;
  }

  /**
   * Send the STK push.
   * @param {{amountMinor:number, currency?:string, phone:string, reference?:string|null, description?:string|null, accountReference?:string|null}} params
   */
  async createIntent({ amountMinor, currency = "KES", phone, reference = null, description = null, accountReference = null } = {}) {
    const amount = Number(amountMinor);
    if (!Number.isInteger(amount) || amount <= 0) {
      throw AppError.badRequest("INVALID_AMOUNT", "Payment amount must be a positive integer in minor units");
    }
    const msisdn = MpesaProvider.normalisePhone(phone);
    if (!/^254\d{9}$/.test(msisdn)) {
      throw AppError.badRequest("INVALID_PHONE", "A valid Kenyan phone number is required for M-Pesa");
    }
    if (!this.shortcode || !this.passkey) {
      throw AppError.unprocessable(
        "GATEWAY_CREDENTIALS_MISSING",
        "The M-Pesa shortcode / passkey are not configured for this tenant"
      );
    }

    const timestamp = new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14);
    const payload = await this.request("POST", "/mpesa/stkpush/v1/processrequest", {
      BusinessShortCode: this.shortcode,
      Password: this.passkey,
      Timestamp: timestamp,
      TransactionType: "PayBillOnline",
      Amount: Math.round(money.toMajor(amount, currency)),
      PartyA: this.shortcode,
      PartyB: msisdn,
      PhoneNumber: msisdn,
      CallBackURL: this.callbackUrl || "",
      AccountReference: accountReference || reference || `INV-${Date.now()}`,
      TransactionDesc: description || "RestroPro order",
    });

    return {
      intentId: payload?.CheckoutRequestID || payload?.checkout_request_id,
      provider: this.name,
      sandbox: this.isSandbox,
      mode: this.mode,
      status: "initiated",
      amountMinor: amount,
      currency,
      settled: false,
      clientPayload: {
        mode: this.mode,
        checkout_request_id: payload?.CheckoutRequestID || null,
        phone: msisdn,
        amount_minor: amount,
        currency,
        instruction: "The customer must approve the M-Pesa prompt on their phone.",
      },
      raw: {
        CheckoutRequestID: payload?.CheckoutRequestID || null,
        ResponseCode: payload?.ResponseCode ?? null,
        CustomerMessage: payload?.CustomerMessage || null,
      },
    };
  }

  /**
   * Poll the STK push result.
   * @param {string} checkoutRequestId
   * @returns {Promise<{resultCode:number, raw:object}>}
   */
  async pollResult(checkoutRequestId) {
    if (!checkoutRequestId) {
      throw AppError.badRequest("INVALID_INTENT", "A checkout request id is required");
    }
    const payload = await this.request("POST", "/mpesa/stkpushquery/v1/query", {
      CheckoutRequestID: checkoutRequestId,
    });
    return { resultCode: Number(payload?.ResultCode ?? -1), raw: payload };
  }

  /**
   * Capture — poll Daraja until the customer approved (ResultCode 0).
   * @param {string} intentId
   * @param {number} amountMinor
   */
  async capture(intentId, amountMinor) {
    const amount = Number(amountMinor);
    if (!Number.isInteger(amount) || amount <= 0) {
      throw AppError.badRequest("INVALID_AMOUNT", "Payment amount must be a positive integer in minor units");
    }

    const { resultCode, raw } = await this.pollResult(intentId);
    if (resultCode !== RESULT_CODE_SUCCESS) {
      throw AppError.unprocessable(
        "GATEWAY_NOT_CAPTURED",
        `M-Pesa has not confirmed the payment (ResultCode: ${resultCode})`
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
      raw: { ResultCode: resultCode, CheckoutRequestID: raw?.CheckoutRequestID || intentId },
    };
  }

  /**
   * Settle — only when Daraja reports the transaction as successful.
   * @param {string} intentId
   */
  async settle(intentId) {
    const { resultCode, raw } = await this.pollResult(intentId);
    if (resultCode !== RESULT_CODE_SUCCESS) {
      throw AppError.unprocessable(
        "GATEWAY_NOT_SETTLED",
        `M-Pesa has not confirmed the payment (ResultCode: ${resultCode})`
      );
    }
    return {
      intentId,
      provider: this.name,
      sandbox: this.isSandbox,
      mode: this.mode,
      status: "settled",
      settled: true,
      raw: { ResultCode: resultCode, CheckoutRequestID: raw?.CheckoutRequestID || intentId },
    };
  }

  /**
   * Verify a webhook signature (HMAC-SHA256 over `${timestamp}.${rawBody}`).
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
   * Daraja does not offer a refund API — the money has to be returned manually.
   * @param {string} intentId
   * @param {number} amountMinor
   */
  async refund(intentId, amountMinor) {
    throw AppError.unprocessable(
      "PROVIDER_NOT_IMPLEMENTED",
      "M-Pesa (Daraja) does not support refunds through the API — return the money manually"
    );
  }
}

module.exports = {
  MpesaProvider,
  LIVE_BASE_URL,
  SANDBOX_BASE_URL,
  RESULT_CODE_SUCCESS,
  DEFAULT_TOLERANCE_SECONDS,
};
