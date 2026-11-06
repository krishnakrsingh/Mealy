/**
 * The gateway drivers.
 *
 * The most important guarantee of this file: a driver NEVER reports a
 * captured or settled payment that the provider did not confirm. In sandbox
 * mode every driver stops at `initiated`.
 *
 * The second guarantee: a webhook is only accepted when its signature is
 * valid (constant time comparison) and its timestamp is fresh. A tampered
 * body is always rejected.
 */

"use strict";

const path = require("path");
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");

require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });

const { StripeProvider } = require("../../src/services/payment_provider.stripe");
const { PayPalProvider } = require("../../src/services/payment_provider.paypal");
const { MpesaProvider } = require("../../src/services/payment_provider.mpesa");
const { JazzCashProvider } = require("../../src/services/payment_provider.jazzcash");
const { TelebirrProvider } = require("../../src/services/payment_provider.telebirr");
const {
  SandboxProvider,
  CashProvider,
  buildProvider,
  verifyHmacSignature,
  timingSafeEqualStr,
  parseSignatureHeader,
  isFreshTimestamp,
} = require("../../src/services/gateway_credential.service");

const { stubFetch } = require("./_stub");

const WEBHOOK_SECRET = "whsec_test_secret";
const BODY = JSON.stringify({ event: "payment.captured", id: "pay_123" });

/**
 * Sign a body the way the drivers expect it.
 * @param {string} secret
 * @param {string} body
 * @param {number} timestamp epoch seconds
 */
function sign(secret, body, timestamp = Math.floor(Date.now() / 1000)) {
  const digest = crypto.createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  return `t=${timestamp},v1=${digest}`;
}

/* -------------------------------------------------------------------------- */
/* The drivers                                                                  */
/* -------------------------------------------------------------------------- */

/** The fetch based drivers and the canned answer each of them needs. */
const FETCH_DRIVERS = [
  {
    name: "paypal",
    create: () =>
      new PayPalProvider({
        clientId: "id",
        clientSecret: "secret",
        webhookSecret: WEBHOOK_SECRET,
        mode: "sandbox",
      }),
    intentParams: { amountMinor: 12500, currency: "USD" },
    answer: (url) => {
      if (url.includes("/v2/checkout/orders")) {
        return { body: { id: "ORDER-1", status: "CREATED", links: [{ rel: "approve", href: "https://pay" }] } };
      }
      return { body: { id: "ORDER-1", status: "COMPLETED" } };
    },
  },
  {
    name: "mpesa",
    create: () =>
      new MpesaProvider({
        consumerKey: "ck",
        consumerSecret: "cs",
        shortcode: "174379",
        passkey: "pass",
        webhookSecret: WEBHOOK_SECRET,
        mode: "sandbox",
      }),
    intentParams: { amountMinor: 12500, currency: "KES", phone: "0712345678" },
    answer: (url) => {
      if (url.includes("/oauth/v1/generate")) return { body: { access_token: "token" } };
      if (url.includes("processrequest")) return { body: { CheckoutRequestID: "CHK-1", ResponseCode: 0 } };
      return { body: { ResultCode: 0, CheckoutRequestID: "CHK-1" } };
    },
  },
  {
    name: "jazzcash",
    create: () =>
      new JazzCashProvider({
        merchantId: "MID",
        merchantPassword: "pw",
        merchantIntegritySalt: "salt",
        username: "user",
        webhookSecret: WEBHOOK_SECRET,
        mode: "sandbox",
      }),
    intentParams: { amountMinor: 12500, currency: "PKR" },
    answer: (url) => {
      if (url.includes("/refunds")) return { body: { transaction_id: "TX-1", status: "1" } };
      return { body: { orderId: "ORDER-1", status: "Pending", redirectUrl: "https://jazz" } };
    },
  },
  {
    name: "telebirr",
    create: () =>
      new TelebirrProvider({
        appId: "app",
        appSecret: "secret",
        merchantCode: "M",
        webhookSecret: WEBHOOK_SECRET,
        mode: "sandbox",
      }),
    intentParams: { amountMinor: 12500, currency: "ETB" },
    answer: (url) => {
      if (url.includes("/Query")) return { body: { transaction: { id: "TX-1", state: "SUCCESS" } } };
      return { body: { transaction: { id: "TX-1", checkoutUrl: "https://telebirr", qrCode: "data:image/png" } } };
    },
  },
];

/** The Stripe driver with an injected fake client. */
function stripeProvider(mode = "sandbox") {
  return new StripeProvider({
    secretKey: "sk_test_x",
    webhookSecret: WEBHOOK_SECRET,
    publishableKey: "pk_test_x",
    mode,
    clientFactory: () => ({
      paymentIntents: {
        create: async () => ({ id: "pi_1", status: "requires_payment_method", client_secret: "secret_x" }),
        capture: async () => ({ id: "pi_1", status: "succeeded", amount_received: 1000 }),
        retrieve: async () => ({ id: "pi_1", status: "succeeded" }),
      },
      refunds: {
        create: async () => ({ id: "re_1", status: "succeeded", amount: 1000 }),
      },
    }),
  });
}

test("every gateway driver stops at 'initiated' when it creates an intent", async () => {
  for (const driver of FETCH_DRIVERS) {
    const restore = stubFetch(driver.answer);
    try {
      const provider = driver.create();
      const intent = await provider.createIntent(driver.intentParams || { amountMinor: 12500 });

      assert.equal(intent.status, "initiated", `${driver.name} must start at initiated`);
      assert.equal(intent.settled, false, `${driver.name} must never settle on create`);
      assert.equal(intent.sandbox, true, `${driver.name} must report the sandbox`);
      assert.equal(intent.amountMinor, 12500);
    } finally {
      restore();
    }
  }

  const stripe = stripeProvider();
  const stripeIntent = await stripe.createIntent({ amountMinor: 12500, currency: "inr" });
  assert.equal(stripeIntent.status, "initiated");
  assert.equal(stripeIntent.settled, false);
  assert.equal(stripeIntent.sandbox, true);
  assert.equal(stripeIntent.clientPayload.client_secret, "secret_x");
});

test("the sandbox driver only ever produces 'initiated' and never settles", async () => {
  const provider = new SandboxProvider();

  const intent = await provider.createIntent({ amountMinor: 5000 });
  assert.equal(intent.status, "initiated");
  assert.equal(intent.settled, false);
  assert.equal(intent.sandbox, true);
  assert.match(intent.notice, /SANDBOX/);

  const capture = await provider.capture(intent.intentId, 5000);
  assert.equal(capture.status, "initiated", "the sandbox driver must never capture");
  assert.equal(capture.settled, false);

  await assert.rejects(
    () => provider.settle(intent.intentId),
    (error) => error.code === "PROVIDER_NOT_IMPLEMENTED"
  );

  assert.equal(await provider.verifyWebhook({ rawBody: BODY, signature: "anything" }), false);
});

test("cash is always available and is never reported as settled by the driver", async () => {
  const provider = buildProvider("cash", { mode: "live" });
  assert.ok(provider instanceof CashProvider);

  const intent = await provider.createIntent({ amountMinor: 2500 });
  assert.equal(intent.status, "captured");
  assert.equal(intent.settled, false);

  await assert.rejects(
    () => provider.settle(intent.intentId),
    (error) => error.code === "PROVIDER_NOT_IMPLEMENTED"
  );
});

test("a driver only reports 'captured' when the provider confirmed it", async () => {
  for (const driver of FETCH_DRIVERS) {
    const restore = stubFetch(() => ({ body: { ResultCode: -1, status: "FAILED", purchase_units: [] } }));
    try {
      const provider = driver.create();
      await assert.rejects(
        () => provider.capture("intent-1", 12500),
        (error) => Boolean(error.status),
        `${driver.name} must not capture without a provider confirmation`
      );
    } finally {
      restore();
    }
  }
});

test("the drivers expose the platform contract", () => {
  const providers = [
    stripeProvider(),
    ...FETCH_DRIVERS.map((d) => d.create()),
    new SandboxProvider(),
    new CashProvider(),
  ];

  for (const provider of providers) {
    assert.equal(typeof provider.createIntent, "function", `${provider.name}.createIntent`);
    assert.equal(typeof provider.capture, "function", `${provider.name}.capture`);
    assert.equal(typeof provider.verifyWebhook, "function", `${provider.name}.verifyWebhook`);
    assert.equal(typeof provider.refund, "function", `${provider.name}.refund`);
    /* the A3 aliases */
    assert.equal(typeof provider.createPaymentIntent, "function");
    assert.equal(typeof provider.capturePayment, "function");
    assert.equal(typeof provider.verifyWebhookSignature, "function");
  }
});

/* -------------------------------------------------------------------------- */
/* Webhook verification                                                         */
/* -------------------------------------------------------------------------- */

test("every driver verifies a valid webhook signature", () => {
  const providers = [
    stripeProvider(),
    ...FETCH_DRIVERS.map((d) => d.create()),
  ];

  for (const provider of providers) {
    const signature = sign(WEBHOOK_SECRET, BODY);
    assert.equal(
      provider.verifyWebhook({ rawBody: BODY, signature }),
      true,
      `${provider.name} must accept a valid signature`
    );
  }
});

test("every driver rejects a tampered body", () => {
  const providers = [
    stripeProvider(),
    ...FETCH_DRIVERS.map((d) => d.create()),
  ];

  for (const provider of providers) {
    const signature = sign(WEBHOOK_SECRET, BODY);
    const tampered = BODY.replace("pay_123", "pay_999");
    assert.equal(
      provider.verifyWebhook({ rawBody: tampered, signature }),
      false,
      `${provider.name} must reject a tampered body`
    );
    assert.equal(
      provider.verifyWebhook({ rawBody: BODY, signature: `${signature}tampered` }),
      false,
      `${provider.name} must reject a tampered signature`
    );
  }
});

test("every driver rejects a webhook without a configured secret", () => {
  const providers = [
    new StripeProvider({ secretKey: "sk", mode: "sandbox" }),
    new PayPalProvider({ clientId: "a", clientSecret: "b", mode: "sandbox" }),
    new MpesaProvider({ mode: "sandbox" }),
    new JazzCashProvider({ mode: "sandbox" }),
    new TelebirrProvider({ mode: "sandbox" }),
  ];

  for (const provider of providers) {
    assert.equal(
      provider.verifyWebhook({ rawBody: BODY, signature: sign("x", BODY) }),
      false,
      `${provider.name} must reject every webhook without a secret`
    );
  }
});

test("every driver rejects a stale webhook", () => {
  const stale = Math.floor(Date.now() / 1000) - 3600;
  const providers = [
    stripeProvider(),
    ...FETCH_DRIVERS.map((d) => d.create()),
  ];

  for (const provider of providers) {
    const signature = sign(WEBHOOK_SECRET, BODY, stale);
    assert.equal(
      provider.verifyWebhook({ rawBody: BODY, signature }),
      false,
      `${provider.name} must reject a webhook outside the freshness window`
    );
  }
});

test("the signature helper compares in constant time and parses the header", () => {
  assert.equal(timingSafeEqualStr("abcd", "abcd"), true);
  assert.equal(timingSafeEqualStr("abcd", "abce"), false);
  assert.equal(timingSafeEqualStr("abcd", "abc"), false);
  assert.equal(timingSafeEqualStr("", "abc"), false);

  const parsed = parseSignatureHeader("t=1700000000,v1=deadbeef");
  assert.equal(parsed.timestamp, 1700000000);
  assert.deepEqual(parsed.signatures, ["deadbeef"]);

  assert.equal(isFreshTimestamp(Math.floor(Date.now() / 1000), 300), true);
  assert.equal(isFreshTimestamp(Math.floor(Date.now() / 1000) - 3600, 300), false);
  assert.equal(isFreshTimestamp("nonsense", 300), false);
});

test("the signature helper rejects a body that was changed after signing", () => {
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = sign(WEBHOOK_SECRET, BODY, timestamp);

  assert.equal(
    verifyHmacSignature({ rawBody: BODY, signature, secret: WEBHOOK_SECRET }),
    true
  );
  assert.equal(
    verifyHmacSignature({ rawBody: `${BODY} `, signature, secret: WEBHOOK_SECRET }),
    false
  );
  assert.equal(
    verifyHmacSignature({ rawBody: BODY, signature, secret: "another-secret" }),
    false
  );
  assert.equal(
    verifyHmacSignature({ rawBody: BODY, signature, secret: "" }),
    false
  );
});

/* -------------------------------------------------------------------------- */
/* The factory                                                                  */
/* -------------------------------------------------------------------------- */

test("the factory builds a driver for every gateway of the catalogue", () => {
  const cases = [
    ["stripe", { secret_key: "sk" }, "stripe"],
    ["razorpay", { key_id: "id", key_secret: "secret" }, "razorpay"],
    ["paypal", { client_id: "id", client_secret: "secret" }, "paypal"],
    ["mpesa", { consumer_key: "ck", consumer_secret: "cs" }, "mpesa"],
    ["jazzcash", { merchant_id: "m", merchant_password: "p" }, "jazzcash"],
    ["telebirr", { app_id: "a", app_secret: "s" }, "telebirr"],
    ["cash", {}, "cash"],
    ["sandbox", {}, "sandbox"],
  ];

  for (const [gateway, credentials, expected] of cases) {
    const provider = buildProvider(gateway, { mode: "sandbox", credentials });
    assert.equal(provider.name, expected, `${gateway} must build a ${expected} driver`);
  }
});

test("the factory falls back to the clearly labelled sandbox driver", () => {
  const provider = buildProvider("unknown-gateway", { mode: "live" });
  assert.equal(provider.name, "sandbox");
  assert.equal(provider.isSandbox, true);
});

test("a driver built in live mode is not a sandbox driver", () => {
  const provider = buildProvider("stripe", { mode: "live", credentials: { secret_key: "sk" } });
  assert.equal(provider.isSandbox, false);
  assert.equal(provider.mode, "live");
});
