/**
 * Stripe payment provider (PaymentIntents + Card Element).
 *
 * The driver implements the platform provider contract:
 *
 *   createIntent({ amountMinor, currency, receipt, notes, metadata })
 *   capture(intentId, amountMinor)
 *   verifyWebhook({ rawBody, signature, timestamp })
 *   refund(intentId, amountMinor)
 *   settle(intentId)
 *
 * HONESTY RULE
 * ------------
 * `createIntent` NEVER returns a captured or settled payment — it returns
 * `initiated`. A payment becomes `captured` only after Stripe itself confirms
 * it: either a successful capture response or a verified webhook. `settle` is
 * only reported when Stripe says the intent succeeded.
 *
 * The webhook signature is verified locally with HMAC-SHA256 over
 * `${timestamp}.${rawBody}` (the Stripe scheme) using a constant time
 * comparison and a timestamp freshness window.
 */

const { AppError } = require("../utils/errors");

/** Stripe API version pinned by the platform. */
const STRIPE_API_VERSION = "2023-10-16";

/** Default freshness window for a webhook signature (seconds). */
const DEFAULT_TOLERANCE_SECONDS = 300;

class StripeProvider {
  /**
   * @param {{secretKey?:string, webhookSecret?:string, publishableKey?:string, mode?:string, toleranceSeconds?:number, clientFactory?:Function}} config
   */
  constructor({
    secretKey = "",
    webhookSecret = "",
    publishableKey = "",
    mode = "sandbox",
    toleranceSeconds = DEFAULT_TOLERANCE_SECONDS,
    clientFactory = null,
  } = {}) {
    this.name = "stripe";
    this.secretKey = secretKey;
    this.webhookSecret = webhookSecret;
    this.publishableKey = publishableKey;
    this.mode = mode === "live" ? "live" : "sandbox";
    this.isSandbox = this.mode !== "live";
    this.toleranceSeconds = Number(toleranceSeconds) || DEFAULT_TOLERANCE_SECONDS;
    /* Test seam: a fake Stripe client can be injected. */
    this.clientFactory = clientFactory;
  }

  /** Lazily build the Stripe SDK client. */
  client() {
    if (typeof this.clientFactory === "function") return this.clientFactory();
    if (!this.secretKey) {
      throw AppError.unprocessable(
        "GATEWAY_CREDENTIALS_MISSING",
        "The Stripe secret key is not configured for this tenant"
      );
    }
    // eslint-disable-next-line global-require, import/no-dynamic-require
    const Stripe = require("stripe");
    return new Stripe(this.secretKey, { apiVersion: STRIPE_API_VERSION });
  }

  /**
   * Create a PaymentIntent.
   * @param {{amountMinor:number, currency?:string, receipt?:string|null, notes?:object|null, metadata?:object|null, idempotencyKey?:string|null}} params
   */
  async createIntent({ amountMinor, currency = "INR", receipt = null, notes = null, metadata = null, idempotencyKey = null } = {}) {
    const amount = Number(amountMinor);
    if (!Number.isInteger(amount) || amount <= 0) {
      throw AppError.badRequest("INVALID_AMOUNT", "Payment amount must be a positive integer in minor units");
    }

    const request = {
      amount,
      currency: String(currency || "INR").toLowerCase(),
      automatic_payment_methods: { enabled: true },
      metadata: {
        ...(receipt ? { receipt } : {}),
        ...(notes && typeof notes === "object" ? { notes: JSON.stringify(notes).slice(0, 500) } : {}),
        ...(metadata && typeof metadata === "object" ? metadata : {}),
      },
    };

    const options = idempotencyKey ? { idempotencyKey } : undefined;
    const intent = await this.client().paymentIntents.create(request, options);

    return {
      intentId: intent.id,
      provider: this.name,
      sandbox: this.isSandbox,
      mode: this.mode,
      status: "initiated",
      amountMinor: amount,
      currency,
      settled: false,
      clientPayload: {
        mode: this.mode,
        intent_id: intent.id,
        client_secret: intent.client_secret,
        publishable_key: this.publishableKey || null,
        amount_minor: amount,
        currency,
      },
      raw: {
        id: intent.id,
        status: intent.status,
        client_secret: intent.client_secret,
      },
    };
  }

  /**
   * Capture an authorised PaymentIntent.
   * @param {string} intentId
   * @param {number} amountMinor
   */
  async capture(intentId, amountMinor) {
    const amount = Number(amountMinor);
    if (!Number.isInteger(amount) || amount <= 0) {
      throw AppError.badRequest("INVALID_AMOUNT", "Payment amount must be a positive integer in minor units");
    }
    if (!intentId) {
      throw AppError.badRequest("INVALID_INTENT", "A Stripe intent id is required");
    }

    const intent = await this.client().paymentIntents.capture(intentId, {
      amount_to_capture: amount,
    });

    const captured = intent.status === "succeeded";
    if (!captured) {
      throw AppError.unprocessable(
        "GATEWAY_NOT_CAPTURED",
        `Stripe did not capture the payment (status: ${intent.status})`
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
      raw: { id: intent.id, status: intent.status, amount_received: intent.amount_received },
    };
  }

  /**
   * Report a settlement — only when Stripe confirms the intent succeeded.
   * @param {string} intentId
   */
  async settle(intentId) {
    const intent = await this.client().paymentIntents.retrieve(intentId);
    if (intent.status !== "succeeded") {
      throw AppError.unprocessable(
        "GATEWAY_NOT_SETTLED",
        `Stripe has not confirmed the payment (status: ${intent.status})`
      );
    }
    return {
      intentId,
      provider: this.name,
      sandbox: this.isSandbox,
      mode: this.mode,
      status: "settled",
      settled: true,
      raw: { id: intent.id, status: intent.status },
    };
  }

  /**
   * Verify a Stripe webhook signature.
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
   * Refund a captured payment.
   * @param {string} intentId
   * @param {number} amountMinor
   * @param {{idempotencyKey?:string|null}} options
   */
  async refund(intentId, amountMinor, options = {}) {
    const amount = Number(amountMinor);
    if (!Number.isInteger(amount) || amount <= 0) {
      throw AppError.badRequest("INVALID_AMOUNT", "Refund amount must be a positive integer in minor units");
    }
    if (!intentId) {
      throw AppError.badRequest("INVALID_INTENT", "A Stripe intent id is required");
    }

    const idempotencyKey = options?.idempotencyKey || null;
    const requestOptions = idempotencyKey ? { idempotencyKey } : undefined;
    const refund = await this.client().refunds.create({
      payment_intent: intentId,
      amount,
    }, requestOptions);

    return {
      intentId,
      provider: this.name,
      sandbox: this.isSandbox,
      mode: this.mode,
      status: "refunded",
      amountMinor: amount,
      refundId: refund.id,
      raw: { id: refund.id, status: refund.status, amount: refund.amount },
    };
  }
}

module.exports = {
  StripeProvider,
  STRIPE_API_VERSION,
  DEFAULT_TOLERANCE_SECONDS,
};
