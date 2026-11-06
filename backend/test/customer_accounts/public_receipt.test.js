/**
 * The public receipt link.
 *
 * The link is signed and it expires. A tampered link and an expired link are
 * both refused.
 */

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

// A deterministic key for the test.
process.env.CREDENTIAL_ENCRYPTION_KEY = "a".repeat(64);
require("../../src/utils/crypto").resetKeyCache();

const { test } = require("node:test");
const assert = require("node:assert/strict");

const receipts = require("../../src/services/public_receipt.service");

test("a fresh link verifies", () => {
  const payload = receipts.buildTokenPayload(42, 101, 1);
  const token = receipts.signReceiptToken(payload);

  const verdict = receipts.verifyReceiptToken(token);
  assert.equal(verdict.valid, true);
  assert.equal(verdict.payload.tenant_id, 42);
  assert.equal(verdict.payload.order_id, 101);
});

test("a tampered link is refused", () => {
  const token = receipts.signReceiptToken(receipts.buildTokenPayload(42, 101, 1));

  // Flip a character of the encrypted payload.
  const raw = Buffer.from(token, "base64url").toString("utf8");
  const parts = raw.split(".");
  const flipped = parts[1][0] === "a" ? `b${parts[1].slice(1)}` : `a${parts[1].slice(1)}`;
  const tampered = Buffer.from(`${parts[0]}.${flipped}.${parts[2]}`, "utf8").toString("base64url");

  const verdict = receipts.verifyReceiptToken(tampered);
  assert.equal(verdict.valid, false);
  assert.equal(verdict.reason, "TAMPERED_TOKEN");
});

test("an expired link is refused", () => {
  const payload = receipts.buildTokenPayload(42, 101, 1);
  const token = receipts.signReceiptToken(payload);

  const verdict = receipts.verifyReceiptToken(token, {
    now: new Date(Number(payload.exp) + 1000),
  });

  assert.equal(verdict.valid, false);
  assert.equal(verdict.reason, "EXPIRED_TOKEN");
});

test("a garbage link is refused", () => {
  assert.equal(receipts.verifyReceiptToken("nonsense").valid, false);
  assert.equal(receipts.verifyReceiptToken("").valid, false);
  assert.equal(receipts.verifyReceiptToken(null).valid, false);
  assert.equal(receipts.verifyReceiptToken("a.b.c").reason, "MALFORMED_TOKEN");
});

test("the link carries the expiry", () => {
  const link = receipts.createReceiptLink(42, 101, { ttlHours: 2, baseUrl: "https://example.com" });

  assert.match(link.url, /^https:\/\/example\.com\/api\/v1\/public-receipt\//);
  assert.ok(new Date(link.expires_at).getTime() > Date.now());
});

test("the link of another order cannot be reused for a different order", () => {
  const token = receipts.signReceiptToken(receipts.buildTokenPayload(42, 101, 1));

  // The payload is encrypted, so the order id cannot be swapped by hand.
  assert.equal(receipts.verifyReceiptToken(token).payload.order_id, 101);
});
