/**
 * Payment provider behaviour.
 *
 * The most important guarantee: a SANDBOX payment is never presented as a
 * settled payment, and a mock provider can never be settled by a webhook.
 */

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");

const {
  MockProvider,
  PAYMENT_STATUS,
  SANDBOX_NOTICE,
  getProvider,
  registerProvider,
  listProviders,
} = require("../../src/services/payment_provider.service");
const {
  RazorpayProvider,
  loadCredentials,
  timingSafeEqualHex,
} = require("../../src/services/payment_provider.razorpay");

test("the mock provider is registered and marked as sandbox", () => {
  const provider = getProvider("mock");
  assert.ok(provider);
  assert.equal(provider.isSandbox, true);
  assert.ok(listProviders().includes("mock"));
});

test("creating a mock intent stays in the initiated state", async () => {
  const provider = new MockProvider();
  const intent = await provider.createPaymentIntent({ amountMinor: 12500, currency: "INR" });

  assert.equal(intent.status, PAYMENT_STATUS.INITIATED);
  assert.equal(intent.sandbox, true);
  assert.equal(intent.amountMinor, 12500);
  assert.ok(intent.intentId.startsWith("mock_pi_"));
  assert.equal(intent.notice, SANDBOX_NOTICE);
  assert.match(intent.notice, /SANDBOX/);
});

test("a mock intent rejects an invalid amount", async () => {
  const provider = new MockProvider();
  await assert.rejects(
    () => provider.createPaymentIntent({ amountMinor: 0 }),
    (error) => error.code === "INVALID_AMOUNT"
  );
  await assert.rejects(
    () => provider.createPaymentIntent({ amountMinor: 12.5 }),
    (error) => error.code === "INVALID_AMOUNT"
  );
});

test("capturing a mock payment is not a settlement", async () => {
  const provider = new MockProvider();
  const capture = await provider.capturePayment("mock_pi_1", 12500);

  assert.equal(capture.status, PAYMENT_STATUS.CAPTURED);
  assert.equal(capture.settled, false, "capture must never be a settlement");
  assert.equal(capture.sandbox, true);
});

test("a mock provider never accepts a webhook (it could fake a settlement)", async () => {
  const provider = new MockProvider();
  assert.equal(await provider.verifyWebhookSignature({ rawBody: "{}", signature: "x" }), false);
});

test("settling a mock payment is explicitly labelled as simulated", async () => {
  const provider = new MockProvider();
  const settlement = await provider.settlePayment("mock_pi_1");

  assert.equal(settlement.status, PAYMENT_STATUS.SETTLED);
  assert.equal(settlement.sandbox, true);
  assert.equal(settlement.simulated, true);
  assert.match(settlement.notice, /SANDBOX/);
});

test("the razorpay provider is a sandbox until it is configured as live", () => {
  const sandbox = new RazorpayProvider({ keyId: "k", keySecret: "s", mode: "sandbox" });
  const live = new RazorpayProvider({ keyId: "k", keySecret: "s", mode: "live" });

  assert.equal(sandbox.isSandbox, true);
  assert.equal(live.isSandbox, false);
});

test("the razorpay webhook signature is verified with HMAC-SHA256", () => {
  const secret = "whsec_test";
  const provider = new RazorpayProvider({ keyId: "k", keySecret: "s", webhookSecret: secret });
  const rawBody = JSON.stringify({ event: "payment.captured", payload: { id: 1 } });
  const signature = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");

  assert.equal(provider.verifyWebhookSignature({ rawBody, signature }), true);
  assert.equal(provider.verifyWebhookSignature({ rawBody, signature: "deadbeef" }), false);
  assert.equal(provider.verifyWebhookSignature({ rawBody: "other", signature }), false);
  assert.equal(provider.verifyWebhookSignature({ rawBody, signature: "" }), false);
});

test("a provider without a webhook secret rejects every webhook", () => {
  const provider = new RazorpayProvider({ keyId: "k", keySecret: "s" });
  assert.equal(provider.verifyWebhookSignature({ rawBody: "{}", signature: "abc" }), false);
});

test("the webhook signature check accepts a list of raw body candidates", () => {
  const secret = "whsec_test";
  const provider = new RazorpayProvider({ keyId: "k", keySecret: "s", webhookSecret: secret });
  const rawBody = JSON.stringify({ event: "payment.captured" });
  const signature = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");

  assert.equal(
    provider.verifyWebhookSignature({ rawBody: [Buffer.from("other"), rawBody], signature }),
    true
  );
});

test("hex comparison is length safe", () => {
  assert.equal(timingSafeEqualHex("abcd", "abcd"), true);
  assert.equal(timingSafeEqualHex("abcd", "abce"), false);
  assert.equal(timingSafeEqualHex("abcd", "abc"), false);
  assert.equal(timingSafeEqualHex("", "abc"), false);
});

test("garbage credentials never decrypt into a key", () => {
  assert.equal(loadCredentials(null), null);
  assert.equal(loadCredentials("not-json"), null);
  assert.equal(loadCredentials("{}"), null);
});

test("providers can be registered", () => {
  const custom = { name: "custom", isSandbox: true };
  registerProvider("custom", custom);
  assert.equal(getProvider("custom"), custom);
  assert.equal(getProvider("does-not-exist"), null);
});
