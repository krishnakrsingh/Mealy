/**
 * Two factor authentication: TOTP (RFC 6238 vectors) and recovery codes.
 *
 * The TOTP verification is tested with the official RFC 6238 test vectors
 * (SHA-1, 8 digits) at a FIXED timestamp, so the test never depends on the
 * wall clock.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";
process.env.JWT_SECRET = process.env.JWT_SECRET || "platform-test-secret";
process.env.FRONTEND_DOMAIN_COOKIE = process.env.FRONTEND_DOMAIN_COOKIE || "localhost";

const test = require("node:test");
const assert = require("node:assert/strict");

const twoFactor = require("../../src/services/two_factor.service");

/**
 * The RFC 6238 appendix B secret "12345678901234567890" in base 32.
 */
const RFC_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

test("the RFC 6238 vectors are accepted at their own timestamp", () => {
  const vectors = [
    { time: 59, code: "94287082", epoch: 59 * 1000 },
    { time: 1111111109, code: "07081804", epoch: 1111111109 * 1000 },
    { time: 1234567890, code: "89005924", epoch: 1234567890 * 1000 },
    { time: 2000000000, code: "69279037", epoch: 2000000000 * 1000 },
  ];

  for (const vector of vectors) {
    assert.equal(
      twoFactor.verifyTotp(vector.code, RFC_SECRET, { timestamp: vector.epoch, digits: 8 }),
      true,
      `the vector for T=${vector.time} must be accepted`
    );
    // The code of one vector must not be accepted far away in time.
    assert.equal(
      twoFactor.verifyTotp(vector.code, RFC_SECRET, { timestamp: vector.epoch + 120000, digits: 8 }),
      false,
      `the vector for T=${vector.time} must not be accepted two minutes later`
    );
  }
});

test("the generated code matches the RFC 6238 vector", () => {
  assert.equal(twoFactor.generateTotp(RFC_SECRET, 59 * 1000, 8), "94287082");
  assert.equal(twoFactor.generateTotp(RFC_SECRET, 1111111109 * 1000, 8), "07081804");
});

test("the platform default is a 6 digit code", () => {
  assert.equal(twoFactor.TOTP.digits, 6);
  assert.equal(twoFactor.TOTP.step, 30);
  const code = twoFactor.generateTotp(RFC_SECRET, 59 * 1000);
  assert.equal(code, "287082");
  assert.equal(twoFactor.verifyTotp(code, RFC_SECRET, { timestamp: 59 * 1000 }), true);
});

test("a malformed or wrong code is rejected", () => {
  assert.equal(twoFactor.verifyTotp("", RFC_SECRET, { timestamp: 59 * 1000 }), false);
  assert.equal(twoFactor.verifyTotp("abcdef", RFC_SECRET, { timestamp: 59 * 1000 }), false);
  assert.equal(twoFactor.verifyTotp("000000", RFC_SECRET, { timestamp: 59 * 1000 }), false);
  assert.equal(twoFactor.verifyTotp("94287082", "", { timestamp: 59 * 1000 }), false);
});

test("the otpauth URI carries the secret and the issuer", () => {
  const uri = twoFactor.buildOtpAuthUri(RFC_SECRET, "owner@example.com");
  assert.match(uri, /^otpauth:\/\/totp\//);
  assert.match(uri, /secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ/);
  assert.match(uri, /issuer=RestroPro/);
  assert.match(uri, /period=30/);
});

test("recovery codes are generated, hashed and single use", () => {
  const codes = twoFactor.generateRecoveryCodes(10);
  assert.equal(codes.length, 10);
  assert.equal(new Set(codes).size, 10, "every recovery code must be unique");
  for (const code of codes) {
    assert.match(code, /^[0-9A-F]{5}-[0-9A-F]{5}$/);
  }

  const hash = twoFactor.hashRecoveryCode(codes[0]);
  assert.match(hash, /^[0-9a-f]{64}$/);
  // The hash is stable and case insensitive.
  assert.equal(twoFactor.hashRecoveryCode(codes[0].toLowerCase()), hash);
  // Two different codes never share a hash.
  assert.notEqual(twoFactor.hashRecoveryCode(codes[1]), hash);
});

test("a recovery code can only be consumed once", async () => {
  // The consumption is a single UPDATE ... WHERE used_at IS NULL inside a
  // transaction: the second attempt finds no row and returns false.
  const calls = [];
  const pool = require("../../src/db/pool");
  const original = pool.getPool();

  const row = { id: 7 };
  pool.setPool({
    query: async () => [],
    queryOne: async () => null,
    withTransaction: async (fn) => {
      const conn = {
        query: async (sql, params) => {
          calls.push({ sql, params });
          if (sql.includes("SELECT id FROM two_factor_recovery_codes")) {
            return [[row], []];
          }
          if (sql.includes("UPDATE two_factor_recovery_codes SET used_at")) {
            // The row was already used by a concurrent request.
            return [{ affectedRows: 0 }, []];
          }
          return [{ affectedRows: 1 }, []];
        },
      };
      return fn(conn);
    },
  });

  try {
    const consumed = await twoFactor.consumeRecoveryCode({
      principalType: "user",
      principalId: "owner@example.com",
      code: "ABCDE-12345",
    });
    assert.equal(consumed, false, "a code that was already used must be rejected");
    assert.ok(calls.some((call) => call.sql.includes("used_at IS NULL")));
  } finally {
    pool.setPool(original);
  }
});

test("a recovery code that was never used is accepted", async () => {
  const pool = require("../../src/db/pool");
  const original = pool.getPool();

  pool.setPool({
    query: async () => [],
    queryOne: async () => null,
    withTransaction: async (fn) =>
      fn({
        query: async (sql) => {
          if (sql.includes("SELECT id FROM two_factor_recovery_codes")) {
            return [[{ id: 7 }], []];
          }
          return [{ affectedRows: 1 }, []];
        },
      }),
  });

  try {
    const consumed = await twoFactor.consumeRecoveryCode({
      principalType: "user",
      principalId: "owner@example.com",
      code: "ABCDE-12345",
    });
    assert.equal(consumed, true);
  } finally {
    pool.setPool(original);
  }
});

test("the 2FA requirement depends on the user, the tenant and the role", () => {
  assert.equal(twoFactor.isTwoFactorRequired({ userEnabled: true }), true);
  assert.equal(twoFactor.isTwoFactorRequired({ tenantRequired: true }), true);
  assert.equal(
    twoFactor.isTwoFactorRequired({ tenantRequiresForAdmins: true, role: "admin" }),
    true
  );
  assert.equal(
    twoFactor.isTwoFactorRequired({ tenantRequiresForAdmins: true, role: "user" }),
    false
  );
  assert.equal(twoFactor.isTwoFactorRequired({}), false);
});

test("the sign-in challenge is signed, short lived and purpose bound", () => {
  const token = twoFactor.generateChallengeToken({
    username: "owner@example.com",
    tenant_id: 7,
    role: "admin",
  });
  const decoded = twoFactor.verifyChallengeToken(token);
  assert.equal(decoded.pending_two_factor, true);
  assert.equal(decoded.username, "owner@example.com");
  assert.equal(decoded.tenant_id, 7);

  assert.throws(() => twoFactor.verifyChallengeToken("not-a-token"), /challenge/i);
});
