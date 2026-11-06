/**
 * PayPal payment provider (Orders v2 + capture).
 *
 * The driver implements the platform provider contract:
 *
 *   createIntent({ amountMinor, currency, receipt, notes })
 *   capture(intentId, amountMinor)
 *   verifyWebhook({ rawBody, signature, timestamp })
 *   refund(intentId, amountMinor)
 *   settle(intentId)
 *
 * HONESTY RULE
 * ------------
 * Creating an order only produces `initiated` — the guest still has to approve
 * the payment in the PayPal window. The payment becomes `captured` only when
 * PayPal answers the capture call with `COMPLETED`, and `settled` only when
 * PayPal reports the capture as COMPLETED / PAYMENT.CAPTURED.
 */

const { AppError } = require("../utils/errors");
const money = require("../utils/money");

const LIVE_BASE_URL = "https://api-m.paypal.com";
const SANDBOX_BASE_URL = "https://api-m.sandbox.paypal.com";
const DEFAULT_TIMEOUT_MS = 20000;
const DEFAULT_TOLERANCE_SECONDS = 300;

class PayPalProvider {
  /**
   * @param {{clientId?:string, clientSecret?:string, webhookSecret?:string, mode?:string, baseUrl?:string, toleranceSeconds?:number}} config
   */
  constructor({
    clientId = "",
    clientSecret = "",
    webhookSecret = "",
    mode = "sandbox",
    baseUrl = null,
    toleranceSeconds = DEFAULT_TOLERANCE_SECONDS,
  } = {}) {
    this.name = "paypal";
    this.clientId = clientId;
    this.clientSecret = clientSecret;
    this.webhookSecret = webhookSecret;
    this.mode = mode === "live" ? "live" : "sandbox";
    this.isSandbox = this.mode !== "live";
    this.baseUrl = baseUrl || (this.isSandbox ? SANDBOX_BASE_URL : LIVE_BASE_URL);
    this.toleranceSeconds = Number(toleranceSeconds) || DEFAULT_TOLERANCE_SECONDS;
  }

  /**
   * Authenticated call against the PayPal REST API.
   * @param {string} method
   * @param {string} path
   * @param {object|null} body
   */
  async request(method, path, body = null) {
    if (!this.clientId || !this.clientSecret) {
      throw AppError.unprocessable(
        "GATEWAY_CREDENTIALS_MISSING",
        "The PayPal client id / secret are not configured for this tenant"
      );
    }
    const auth = Buffer.from(`${this.clientId}:${this.clientSecret}`).toString("base64");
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
          payload?.message || payload?.details?.[0]?.description || `PayPal request failed (${response.status})`;
        throw AppError.paymentRequired("GATEWAY_ERROR", description);
      }
      return payload;
    } catch (error) {
      if (error.status) throw error;
      if (error.name === "AbortError") {
        throw AppError.unprocessable("GATEWAY_TIMEOUT", "PayPal did not respond in time");
      }
      throw AppError.unprocessable("GATEWAY_UNREACHABLE", "Could not reach PayPal");
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Create a PayPal order (the payment intent).
   * @param {{amountMinor:number, currency?:string, receipt?:string|null, notes?:object|null}} params
   */
  async createIntent({ amountMinor, currency = "USD", receipt = null, notes = null } = {}) {
    const amount = Number(amountMinor);
    if (!Number.isInteger(amount) || amount <= 0) {
      throw AppError.badRequest("INVALID_AMOUNT", "Payment amount must be a positive integer in minor units");
    }
    const minorUnits = money.minorUnits(currency);
    const value = money.toMajor(amount, currency).toFixed(minorUnits === 1 ? 0 : 2);

    const payload = await this.request("POST", "/v2/checkout/orders", {
      intent: "CAPTURE",
      purchase_units: [
        {
          reference_id: receipt || undefined,
          description: (notes && notes.description) || "RestroPro order",
          amount: {
            currency_code: String(currency || "USD").toUpperCase(),
            value,
          },
        },
      ],
      application_context: {
        shipping_preference: "NO_SHIPPING",
      },
    });

    const approve = (payload?.links || []).find((l) => l.rel === "approve" || l.rel === "payer-action");

    return {
      intentId: payload?.id,
      provider: this.name,
      sandbox: this.isSandbox,
      mode: this.mode,
      status: "initiated",
      amountMinor: amount,
      currency,
      settled: false,
      clientPayload: {
        mode: this.mode,
        order_id: payload?.id,
        approve_url: approve ? approve.href : null,
        amount_minor: amount,
        currency,
      },
      raw: { id: payload?.id, status: payload?.status },
    };
  }

  /**
   * Capture a PayPal order.
   * @param {string} intentId
   * @param {number} amountMinor
   */
  async capture(intentId, amountMinor) {
    const amount = Number(amountMinor);
    if (!Number.isInteger(amount) || amount <= 0) {
      throw AppError.badRequest("INVALID_AMOUNT", "Payment amount must be a positive integer in minor units");
    }
    if (!intentId) {
      throw AppError.badRequest("INVALID_INTENT", "A PayPal order id is required");
    }

    const payload = await this.request("POST", `/v2/checkout/orders/${encodeURIComponent(intentId)}/capture`, {});
    const capture = payload?.purchase_units?.[0]?.payments?.captures?.[0] || null;
    const status = capture?.status || payload?.status;

    if (status !== "COMPLETED") {
      throw AppError.unprocessable(
        "GATEWAY_NOT_CAPTURED",
        `PayPal did not capture the payment (status: ${status || "unknown"})`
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
      gatewayPaymentId: capture?.id || null,
      raw: { id: intentId, status, capture_id: capture?.id || null },
    };
  }

  /**
   * Report a settlement — PayPal must report the capture as COMPLETED.
   * @param {string} intentId
   */
  async settle(intentId) {
    const payload = await this.request("GET", `/v2/checkout/orders/${encodeURIComponent(intentId)}`, null);
    const capture = payload?.purchase_units?.[0]?.payments?.captures?.[0] || null;
    if (!capture || capture.status !== "COMPLETED") {
      throw AppError.unprocessable(
        "GATEWAY_NOT_SETTLED",
        `PayPal has not confirmed the payment (status: ${capture?.status || payload?.status || "unknown"})`
      );
    }
    return {
      intentId,
      provider: this.name,
      sandbox: this.isSandbox,
      mode: this.mode,
      status: "settled",
      settled: true,
      gatewayPaymentId: capture.id,
      raw: { id: intentId, status: capture.status },
    };
  }

  /**
   * Verify a webhook signature.
   *
   * PayPal signs its webhooks through a verification API rather than an HMAC
   * header. RestroPro therefore uses the tenant's webhook secret to build a
   * local HMAC over `${timestamp}.${rawBody}` (constant time comparison, with
   * a timestamp freshness window). A tenant that wants PayPal's native
   * verification can call `verifySignatureRemote()`.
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

  /**
   * Ask PayPal to verify a webhook signature (network call).
   * @param {{rawBody:string|Buffer, headers:object}} params
   */
  async verifySignatureRemote({ rawBody, headers = {} } = {}) {
    const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody || ""));
    const payload = await this.request("POST", "/v1/notifications/verify-webhook-signature", {
      auth_algo: headers["paypal-auth-algo"] || "SHA256withRSA",
      cert_url: headers["paypal-cert-url"] || "",
      transmission_id: headers["paypal-transmission-id"] || "",
      transmission_sig: headers["paypal-transmission-sig"] || "",
      transmission_time: headers["paypal-transmission-time"] || "",
      webhook_id: headers["paypal-webhook-id"] || "",
      webhook_event: JSON.parse(body.toString("utf8") || "{}"),
    });
    return payload?.verification_status === "SUCCESS";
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
   * Refund a captured PayPal payment.
   * @param {string} intentId
   * @param {number} amountMinor
   */
  async refund(intentId, amountMinor) {
    const amount = Number(amountMinor);
    if (!Number.isInteger(amount) || amount <= 0) {
      throw AppError.badRequest("INVALID_AMOUNT", "Refund amount must be a positive integer in minor units");
    }
    if (!intentId) {
      throw AppError.badRequest("INVALID_INTENT", "A PayPal order id is required");
    }

    const order = await this.request("GET", `/v2/checkout/orders/${encodeURIComponent(intentId)}`, null);
    const capture = order?.purchase_units?.[0]?.payments?.captures?.[0] || null;
    if (!capture || !capture.id) {
      throw AppError.unprocessable("GATEWAY_NOT_CAPTURED", "The PayPal order has no capture to refund");
    }

    const captureCurrency = capture.amount?.currency_code || "USD";
    const payload = await this.request(
      "POST",
      `/v2/payments/captures/${encodeURIComponent(capture.id)}/refund`,
      { amount: { value: money.toMajor(amount, captureCurrency).toFixed(2), currency_code: captureCurrency } }
    );

    return {
      intentId,
      provider: this.name,
      sandbox: this.isSandbox,
      mode: this.mode,
      status: "refunded",
      amountMinor: amount,
      refundId: payload?.id || null,
      raw: { id: payload?.id || null, status: payload?.status || null },
    };
  }
}

module.exports = {
  PayPalProvider,
  LIVE_BASE_URL,
  SANDBOX_BASE_URL,
  DEFAULT_TOLERANCE_SECONDS,
};
