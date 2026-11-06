/**
 * Aggregator webhooks: signature verification, IP allow list, payload shape.
 */

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";
process.env.CREDENTIAL_ENCRYPTION_KEY =
  process.env.CREDENTIAL_ENCRYPTION_KEY || "a".repeat(64);

const { test } = require("node:test");
const assert = require("node:assert/strict");

const aggregator = require("../../src/services/aggregator.service");

const SECRET = "whsec_test_secret";
const BODY = JSON.stringify({ order_id: "ext-1", items: [{ id: 1, quantity: 2 }] });

function sign(body = BODY, timestamp = Math.floor(Date.now() / 1000), secret = SECRET) {
  return aggregator.computeWebhookSignature({ secret, timestamp, body });
}

test("a valid signature is accepted", () => {
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = sign(BODY, timestamp);

  const verdict = aggregator.verifyWebhookSignature({
    secret: SECRET,
    timestamp,
    body: BODY,
    signature,
  });

  assert.equal(verdict.valid, true);
  assert.equal(verdict.reason, null);
});

test("a tampered body is rejected", () => {
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = sign(BODY, timestamp);

  const verdict = aggregator.verifyWebhookSignature({
    secret: SECRET,
    timestamp,
    body: JSON.stringify({ order_id: "ext-2", items: [{ id: 1, quantity: 2 }] }),
    signature,
  });

  assert.equal(verdict.valid, false);
  assert.equal(verdict.reason, "SIGNATURE_MISMATCH");
});

test("a stale timestamp is rejected", () => {
  const timestamp = Math.floor(Date.now() / 1000) - 3600;
  const signature = sign(BODY, timestamp);

  const verdict = aggregator.verifyWebhookSignature({
    secret: SECRET,
    timestamp,
    body: BODY,
    signature,
  });

  assert.equal(verdict.valid, false);
  assert.equal(verdict.reason, "STALE_TIMESTAMP");
});

test("a signature made with another secret is rejected", () => {
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = sign(BODY, timestamp, "another_secret");

  const verdict = aggregator.verifyWebhookSignature({
    secret: SECRET,
    timestamp,
    body: BODY,
    signature,
  });

  assert.equal(verdict.valid, false);
  assert.equal(verdict.reason, "SIGNATURE_MISMATCH");
});

test("a missing signature is rejected", () => {
  const verdict = aggregator.verifyWebhookSignature({
    secret: SECRET,
    timestamp: Math.floor(Date.now() / 1000),
    body: BODY,
    signature: null,
  });

  assert.equal(verdict.valid, false);
  assert.equal(verdict.reason, "NO_SIGNATURE");
});

test("the timestamp may be sent in milliseconds", () => {
  const timestamp = Date.now();
  const signature = sign(BODY, timestamp);

  const verdict = aggregator.verifyWebhookSignature({
    secret: SECRET,
    timestamp,
    body: BODY,
    signature,
  });

  assert.equal(verdict.valid, true);
});

test("an empty allow list allows every address", () => {
  assert.equal(aggregator.isIpAllowed("203.0.113.7", null), true);
  assert.equal(aggregator.isIpAllowed("203.0.113.7", "  "), true);
});

test("the allow list accepts the listed addresses only", () => {
  const allowlist = "203.0.113.7, 198.51.100.4";

  assert.equal(aggregator.isIpAllowed("203.0.113.7", allowlist), true);
  assert.equal(aggregator.isIpAllowed("198.51.100.4", allowlist), true);
  assert.equal(aggregator.isIpAllowed("192.0.2.9", allowlist), false);
});

test("the allow list understands a CIDR range", () => {
  assert.equal(aggregator.isIpAllowed("203.0.113.42", "203.0.113.0/24"), true);
  assert.equal(aggregator.isIpAllowed("203.0.114.42", "203.0.113.0/24"), false);
});

test("the allow list accepts a JSON array", () => {
  assert.equal(aggregator.isIpAllowed("203.0.113.7", '["203.0.113.7"]'), true);
  assert.equal(aggregator.isIpAllowed("203.0.113.8", '["203.0.113.7"]'), false);
});

test("the external order id is read from the known aliases", () => {
  assert.equal(aggregator.extractExternalOrderId({ order_id: "abc" }), "abc");
  assert.equal(aggregator.extractExternalOrderId({ external_order_id: "def" }), "def");
  assert.equal(aggregator.extractExternalOrderId({ data: { orderId: "ghi" } }), "ghi");
  assert.equal(aggregator.extractExternalOrderId({}), null);
});

test("the provider payload is normalised", () => {
  const normalised = aggregator.normalizeAggregatorPayload({
    order_id: "ext-9",
    customer: {
      name: "Asha",
      phone: "9999900000",
      address: { address_line1: "1 Road", city: "Pune", pincode: "411001" },
    },
    items: [{ id: 12, name: "Paneer Tikka", quantity: 2, price: 250 }],
    total: 500,
    is_operator_supply: true,
  });

  assert.equal(normalised.externalOrderId, "ext-9");
  assert.equal(normalised.customer.name, "Asha");
  assert.equal(normalised.customer.phone, "9999900000");
  assert.equal(normalised.customer.city, "Pune");
  assert.equal(normalised.items.length, 1);
  assert.equal(normalised.items[0].quantity, 2);
  assert.equal(normalised.totalAmountMinor, 50000);
  assert.equal(normalised.isOperatorSupply, true);
});

test("the webhook secret is stored encrypted and read back", () => {
  const encrypted = aggregator.encryptSecret(SECRET);

  assert.notEqual(encrypted, SECRET);
  assert.ok(encrypted.startsWith("{"));
  assert.equal(aggregator.decryptSecret(encrypted), SECRET);
});

test("a legacy plaintext secret is still readable", () => {
  assert.equal(aggregator.decryptSecret("plain-secret"), "plain-secret");
});
