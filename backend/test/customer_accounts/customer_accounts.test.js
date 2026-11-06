/**
 * Customer accounts — the pure decision logic.
 *
 * Everything here runs without a database: the normalisers, the lockout
 * decision, the token handling and the ownership guard.
 */

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const accounts = require("../../src/services/customer_account.service");
const portal = require("../../src/services/customer_portal.service");

test("the e-mail address is normalised", () => {
  assert.equal(accounts.normalizeEmail("  Guest@Example.COM "), "guest@example.com");
  assert.equal(accounts.normalizeEmail(""), null);
  assert.equal(accounts.normalizeEmail(null), null);
  assert.equal(accounts.isValidEmail("guest@example.com"), true);
  assert.equal(accounts.isValidEmail("not-an-email"), false);
});

test("the phone number keeps only its digits", () => {
  assert.equal(accounts.normalizePhone("+91 98765-43210"), "+919876543210");
  assert.equal(accounts.normalizePhone("98765 43210"), "9876543210");
  assert.equal(accounts.normalizePhone(""), null);
  assert.equal(accounts.isValidPhone("+919876543210"), true);
  assert.equal(accounts.isValidPhone("12"), false);
});

test("the account row never leaks the password hash", () => {
  const sanitized = accounts.sanitizeAccount({
    id: 4,
    tenant_id: 2,
    email: "guest@example.com",
    password_hash: "$2a$10$verysecret",
    guest_session_token: "abc",
    status: "active",
    email_verified_at: null,
  });

  assert.equal("password_hash" in sanitized, false);
  assert.equal("guest_session_token" in sanitized, false);
  assert.equal(sanitized.email, "guest@example.com");
  assert.equal(sanitized.email_verified, false);
});

test("five failed attempts lock the identifier out", () => {
  const now = new Date("2026-10-22T10:00:00Z");
  const attempts = [
    { successful: 0, created_at: "2026-10-22T09:58:00Z" },
    { successful: 0, created_at: "2026-10-22T09:59:00Z" },
    { successful: 0, created_at: "2026-10-22T09:59:30Z" },
    { successful: 0, created_at: "2026-10-22T09:59:45Z" },
    { successful: 0, created_at: "2026-10-22T09:59:50Z" },
  ];

  const locked = accounts.evaluateLockout(attempts, { now });
  assert.equal(locked.locked, true);
  assert.equal(locked.failures, 5);
  assert.ok(locked.retryAfterMinutes > 0);

  const open = accounts.evaluateLockout(attempts.slice(0, 4), { now });
  assert.equal(open.locked, false);
  assert.equal(open.failures, 4);
});

test("a successful attempt does not count towards the lockout", () => {
  const now = new Date("2026-10-22T10:00:00Z");
  const attempts = [
    { successful: 0, created_at: "2026-10-22T09:58:00Z" },
    { successful: 1, created_at: "2026-10-22T09:59:00Z" },
    { successful: 0, created_at: "2026-10-22T09:59:30Z" },
  ];

  const verdict = accounts.evaluateLockout(attempts, { now });
  assert.equal(verdict.failures, 2);
  assert.equal(verdict.locked, false);
});

test("an old failure falls out of the lockout window", () => {
  const now = new Date("2026-10-22T10:00:00Z");
  const attempts = Array.from({ length: 9 }, () => ({
    successful: 0,
    created_at: "2026-10-22T08:00:00Z",
  }));

  const verdict = accounts.evaluateLockout(attempts, { now });
  assert.equal(verdict.failures, 0);
  assert.equal(verdict.locked, false);
});

test("the one-time code is six digits and unique", () => {
  const codes = new Set();
  for (let i = 0; i < 200; i += 1) {
    const code = accounts.generateVerificationCode();
    assert.match(code, /^\d{6}$/);
    assert.equal(codes.has(code), false);
    codes.add(code);
  }
});

test("a one-time code is stored as a digest, never in clear text", () => {
  const digest = accounts.hashSecretValue("123456");
  assert.equal(digest.length, 64);
  assert.equal(digest.includes("123456"), false);
  assert.equal(accounts.hashSecretValue("123456"), digest);
  assert.notEqual(accounts.hashSecretValue("123457"), digest);
});

test("the customer token is signed and carries no staff identity", () => {
  const account = { id: 9, tenant_id: 3, token_version: 0 };
  const token = accounts.signAccessToken(account, 12);
  const decoded = accounts.verifyAccessToken(token);

  assert.equal(decoded.typ, "customer");
  assert.equal(decoded.cid, 9);
  assert.equal(decoded.sid, 12);
  assert.equal("username" in decoded, false);
  assert.equal("tenant_id" in decoded, false);
});

test("a staff token is never accepted as a customer token", () => {
  const jsonwebtoken = require("jsonwebtoken");
  const { CONFIG } = require("../../src/config");

  const staffToken = jsonwebtoken.sign(
    { tenant_id: 1, username: "cashier", role: "user" },
    CONFIG.JWT_SECRET,
    { issuer: CONFIG.FRONTEND_DOMAIN_COOKIE }
  );

  assert.throws(() => accounts.verifyAccessToken(staffToken), /expired|invalid/i);
});

test("a garbage token is never accepted", () => {
  assert.throws(() => accounts.verifyAccessToken("not-a-token"), /expired|invalid/i);
});

test("a resource of another customer is reported as not found", () => {
  assert.doesNotThrow(() => portal.assertOwnership(4, 4));
  assert.throws(() => portal.assertOwnership(5, 4), (error) => {
    assert.equal(error.status, 404);
    assert.equal(error.code, "RESOURCE_NOT_FOUND");
    return true;
  });
});

test("the order state of the customer history is readable", () => {
  assert.equal(portal.orderState({ status: "ready" }), "ready");
  assert.equal(portal.orderState({ status: "in_preparation" }), "in_preparation");
  assert.equal(portal.orderState({ status: "completed" }), "completed");
  assert.equal(portal.orderState({ status: "cancelled" }), "cancelled");
  assert.equal(portal.orderState({ status: "created" }), "created");
});

test("the totals of an order are computed in minor units", () => {
  const totals = portal.summarizeTotals({}, [
    { quantity: 2, price_minor: 12500, addons: [], tax_minor: 0 },
    { quantity: 1, price_minor: 5000, addons: [{ price_minor: 500 }], tax_minor: 250 },
  ]);

  assert.equal(totals.subtotal_minor, 30500);
  assert.equal(totals.tax_minor, 250);
  assert.equal(totals.total_minor, 30750);
});
