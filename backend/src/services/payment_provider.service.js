/**
 * Payment provider abstraction for guest self-order checkouts.
 *
 * The rest of the application never talks to a gateway directly — it talks to
 * a provider that implements this interface:
 *
 *   createPaymentIntent({ amountMinor, currency, receipt, notes })
 *     -> { intentId, provider, sandbox, status, clientPayload, ... }
 *   capturePayment(intentId, amountMinor)
 *     -> { intentId, provider, sandbox, status, settled }
 *   settlePayment(intentId)
 *     -> { intentId, provider, sandbox, status, settled }
 *   verifyWebhookSignature({ rawBody, signature })
 *     -> boolean
 *   refund(intentId, amountMinor)
 *
 * MONEY STATES (do not conflate them):
 *   initiated -> the gateway accepted an intent, no money moved yet.
 *   captured  -> the gateway confirmed the money was taken.
 *   settled   -> the money is finalised with the gateway / bank.
 *
 * A sandbox provider must NEVER be presented as a settled payment: the
 * checkout row keeps `is_sandbox = 1` and every API response carries the
 * sandbox flag plus a human readable notice.
 */

const { queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");

const PAYMENT_STATUS = Object.freeze({
  INITIATED: "initiated",
  CAPTURED: "captured",
  SETTLED: "settled",
  FAILED: "failed",
  REFUNDED: "refunded",
  PARTIALLY_REFUNDED: "partially_refunded",
});

const SANDBOX_NOTICE =
  "SANDBOX — this is a simulated payment. No real money was taken and no funds were settled.";

/**
 * Base class — every provider extends this.
 */
class PaymentProvider {
  constructor() {
    this.name = "base";
    this.isSandbox = true;
  }

  // eslint-disable-next-line no-unused-vars
  async createPaymentIntent() {
    throw AppError.unprocessable("PROVIDER_NOT_IMPLEMENTED", "Provider does not support payment intents");
  }

  // eslint-disable-next-line no-unused-vars
  async capturePayment() {
    throw AppError.unprocessable("PROVIDER_NOT_IMPLEMENTED", "Provider does not support capture");
  }

  // eslint-disable-next-line no-unused-vars
  async settlePayment() {
    throw AppError.unprocessable("PROVIDER_NOT_IMPLEMENTED", "Provider does not support settlement");
  }

  // eslint-disable-next-line no-unused-vars
  async verifyWebhookSignature() {
    return false;
  }

  // eslint-disable-next-line no-unused-vars
  async refund() {
    throw AppError.unprocessable("PROVIDER_NOT_IMPLEMENTED", "Provider does not support refunds");
  }
}

/**
 * Fully functional local provider.
 *
 * It behaves like a real provider (intents, capture, refunds) but it is
 * unmistakably a sandbox: every result carries `sandbox: true` and the notice.
 * It never accepts webhooks — a mock can never "settle" by itself.
 */
class MockProvider extends PaymentProvider {
  constructor() {
    super();
    this.name = "mock";
    this.isSandbox = true;
    this.notice = SANDBOX_NOTICE;
  }

  async createPaymentIntent({ amountMinor, currency = "INR", receipt = null, notes = null } = {}) {
    const amount = Number(amountMinor);
    if (!Number.isInteger(amount) || amount <= 0) {
      throw AppError.badRequest("INVALID_AMOUNT", "Payment amount must be a positive integer in minor units");
    }

    const intentId = `mock_pi_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

    return {
      intentId,
      provider: this.name,
      sandbox: true,
      status: PAYMENT_STATUS.INITIATED,
      amountMinor: amount,
      currency,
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

  async capturePayment(intentId, amountMinor) {
    const amount = Number(amountMinor);
    if (!Number.isInteger(amount) || amount <= 0) {
      throw AppError.badRequest("INVALID_AMOUNT", "Payment amount must be a positive integer in minor units");
    }
    return {
      intentId,
      provider: this.name,
      sandbox: true,
      status: PAYMENT_STATUS.CAPTURED,
      amountMinor: amount,
      settled: false,
      notice: SANDBOX_NOTICE,
    };
  }

  async settlePayment(intentId) {
    return {
      intentId,
      provider: this.name,
      sandbox: true,
      status: PAYMENT_STATUS.SETTLED,
      settled: true,
      simulated: true,
      notice: SANDBOX_NOTICE,
    };
  }

  async verifyWebhookSignature() {
    // A sandbox provider never delivers a webhook — accepting one would let
    // anybody fake a settlement.
    return false;
  }

  async refund(intentId, amountMinor) {
    return {
      intentId,
      provider: this.name,
      sandbox: true,
      status: PAYMENT_STATUS.REFUNDED,
      amountMinor: Number(amountMinor) || 0,
      notice: SANDBOX_NOTICE,
    };
  }
}

/* -------------------------------------------------------------------------- */
/* Registry                                                                    */
/* -------------------------------------------------------------------------- */

const providers = new Map();

/**
 * Register a provider implementation.
 * @param {string} name
 * @param {PaymentProvider} provider
 */
function registerProvider(name, provider) {
  providers.set(String(name).toLowerCase(), provider);
  return provider;
}

/**
 * @param {string} name
 * @param {object} [options] passed to a factory provider (mode, credentials)
 * @returns {PaymentProvider|null}
 */
function getProvider(name, options = null) {
  const entry = providers.get(String(name || "").toLowerCase()) || null;
  if (!entry) return null;
  /* A factory provider is built with the tenant's credentials on demand. */
  if (typeof entry.create === "function") return entry.create(options || {});
  return entry;
}

/**
 * @returns {string[]}
 */
function listProviders() {
  return [...providers.keys()];
}

registerProvider("mock", new MockProvider());

/* -------------------------------------------------------------------------- */
/* Registry — the gateway drivers (agent B2)                                   */
/* -------------------------------------------------------------------------- */

/**
 * The factory of every gateway driver.
 *
 * A factory is registered instead of an instance because the driver needs the
 * tenant's credentials, which only exist at runtime. The factories are the
 * single source of truth for the credential shape (see
 * `src/services/gateway_credential.service.js`).
 */
const GATEWAY_FACTORIES = Object.freeze({
  stripe: (options) => buildGatewayProvider("stripe", options),
  razorpay: (options) => buildGatewayProvider("razorpay", options),
  paypal: (options) => buildGatewayProvider("paypal", options),
  mpesa: (options) => buildGatewayProvider("mpesa", options),
  jazzcash: (options) => buildGatewayProvider("jazzcash", options),
  telebirr: (options) => buildGatewayProvider("telebirr", options),
  cash: (options) => buildGatewayProvider("cash", options),
  sandbox: (options) => buildGatewayProvider("sandbox", options),
});

/**
 * Build a driver through the gateway credential service.
 * The require is lazy so this module never pulls in a driver at load time.
 * @param {string} gateway
 * @param {object} options
 */
function buildGatewayProvider(gateway, options) {
  // eslint-disable-next-line global-require, import/no-dynamic-require
  const { buildProvider } = require("./gateway_credential.service");
  return buildProvider(gateway, options || {});
}

for (const [gatewayName, factory] of Object.entries(GATEWAY_FACTORIES)) {
  registerProvider(gatewayName, {
    name: gatewayName,
    /* A factory is not a payment: it is a builder for the tenant's driver. */
    isSandbox: false,
    isFactory: true,
    create: factory,
  });
}

/**
 * Resolve the provider a tenant should use.
 *
 * When the tenant has active Razorpay credentials they are used, otherwise the
 * sandbox mock is used so the flow stays functional out of the box.
 *
 * @param {number} tenantId
 * @param {{gateway?:string}} [opts]
 * @returns {Promise<{provider: PaymentProvider, gateway: string, mode: string, sandbox: boolean}>}
 */
async function resolveProviderForTenant(tenantId, { gateway = "razorpay" } = {}) {
  const { RazorpayProvider } = require("./payment_provider.razorpay");

  const row = await queryOne(
    `SELECT gateway, credentials, mode, is_active
       FROM gateway_credentials
      WHERE tenant_id = ? AND gateway = ?
      LIMIT 1`,
    [tenantId, gateway]
  );

  if (!row || Number(row.is_active) !== 1) {
    const provider = getProvider("mock");
    return { provider, gateway: "mock", mode: "sandbox", sandbox: true };
  }

  const { loadCredentials } = require("./payment_provider.razorpay");
  const credentials = loadCredentials(row.credentials);

  if (!credentials || !credentials.key_id || !credentials.key_secret) {
    const provider = getProvider("mock");
    return { provider, gateway: "mock", mode: "sandbox", sandbox: true };
  }

  const provider = new RazorpayProvider({
    keyId: credentials.key_id,
    keySecret: credentials.key_secret,
    webhookSecret: credentials.webhook_secret || "",
    mode: row.mode === "live" ? "live" : "sandbox",
  });

  return {
    provider,
    gateway: provider.name,
    mode: row.mode === "live" ? "live" : "sandbox",
    sandbox: provider.isSandbox,
  };
}

module.exports = {
  PAYMENT_STATUS,
  SANDBOX_NOTICE,
  PaymentProvider,
  MockProvider,
  GATEWAY_FACTORIES,
  registerProvider,
  getProvider,
  listProviders,
  resolveProviderForTenant,
};
