/**
 * Wave2 Fix Agent E hardening.
 *
 * Covers:
 *  - encryption domain separation (preflight rejects key reuse,
 *    crypto.js rejects non-hex keys, encryption decrypt fails closed,
 *    AAD round-trip),
 *  - two-factor enroll fail-open removal,
 *  - gift-card PIN lockout after 5 failures,
 *  - display board intentionally-public posture (no-store + rate limit),
 *  - file upload magic-byte sniff.
 *
 * Env must be set before any service/helper is required: `config`
 * snapshots env at load, so the keys below are assigned first.
 */

"use strict";

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";
process.env.JWT_SECRET =
  process.env.JWT_SECRET || "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.CREDENTIAL_ENCRYPTION_KEY =
  "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";
process.env.FRONTEND_DOMAIN_COOKIE = process.env.FRONTEND_DOMAIN_COOKIE || "localhost";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const BACKEND_ROOT = path.resolve(__dirname, "..", "..");

const { checkSecrets } = require("../../src/config/preflight");
const credentialCrypto = require("../../src/utils/crypto");
const encryption = require("../../src/utils/encryption");
const fileManager = require("../../src/services/file_manager.service");
const giftCard = require("../../src/services/gift_card.service");
const twoFactor = require("../../src/services/two_factor.service");
const { CONFIG } = require("../../src/config");
const pool = require("../../src/db/pool");

const STRONG_JWT = crypto.randomBytes(32).toString("hex");
const STRONG_KEY = "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90";
const OTHER_KEY = "f9e8d7c6b5a4938271605f4e3d2c1b0a9f8e7d6c5b4a39281706f5e4d3c2b1a0";

/* -------------------------------------------------------------------------- */
/* Preflight domain separation                                                  */
/* -------------------------------------------------------------------------- */

test("preflight passes with two distinct keys", () => {
  const result = checkSecrets({
    JWT_SECRET: STRONG_JWT,
    ENCRYPTION_KEY: STRONG_KEY,
    CREDENTIAL_ENCRYPTION_KEY: OTHER_KEY,
  });
  assert.deepEqual(result, { ok: true, errors: [] });
});

test("preflight rejects reusing the same key in both domains", () => {
  const result = checkSecrets({
    JWT_SECRET: STRONG_JWT,
    ENCRYPTION_KEY: STRONG_KEY,
    CREDENTIAL_ENCRYPTION_KEY: STRONG_KEY,
  });
  assert.equal(result.ok, false);
  assert.match(result.errors.join(" "), /different/);
});

test("preflight rejects key reuse that differs only by case", () => {
  const result = checkSecrets({
    JWT_SECRET: STRONG_JWT,
    ENCRYPTION_KEY: STRONG_KEY.toUpperCase(),
    CREDENTIAL_ENCRYPTION_KEY: STRONG_KEY.toLowerCase(),
  });
  assert.equal(result.ok, false);
  assert.match(result.errors.join(" "), /different/);
});

/* -------------------------------------------------------------------------- */
/* crypto.js hex-only keys                                                      */
/* -------------------------------------------------------------------------- */

test("crypto.js rejects a 32-character passphrase used as raw UTF-8", () => {
  const previous = process.env.CREDENTIAL_ENCRYPTION_KEY;
  process.env.CREDENTIAL_ENCRYPTION_KEY = "A".repeat(32);
  credentialCrypto.resetKeyCache();
  try {
    assert.equal(credentialCrypto.isConfigured(), false);
    assert.throws(() => credentialCrypto.encrypt("x"), /64 hex characters/);
  } finally {
    if (previous === undefined) delete process.env.CREDENTIAL_ENCRYPTION_KEY;
    else process.env.CREDENTIAL_ENCRYPTION_KEY = previous;
    credentialCrypto.resetKeyCache();
  }
  assert.equal(credentialCrypto.isConfigured(), true);
});

test("crypto.js rejects non-hex 64-character input", () => {
  const previous = process.env.CREDENTIAL_ENCRYPTION_KEY;
  process.env.CREDENTIAL_ENCRYPTION_KEY = "z".repeat(64);
  credentialCrypto.resetKeyCache();
  try {
    assert.throws(() => credentialCrypto.encrypt("x"), /64 hex characters/);
  } finally {
    process.env.CREDENTIAL_ENCRYPTION_KEY = previous;
    credentialCrypto.resetKeyCache();
  }
});

/* -------------------------------------------------------------------------- */
/* encryption decrypt fails closed + AAD                                        */
/* -------------------------------------------------------------------------- */

test("encryption round-trips with and without AAD", () => {
  const sealed = encryption.encrypt("hello", "two_factor");
  assert.equal(encryption.decrypt(sealed, "two_factor"), "hello");
  assert.throws(() => encryption.decrypt(sealed, "invoice_identifier"));
  assert.throws(() => encryption.decrypt(sealed));

  const plain = encryption.encrypt("hello");
  assert.equal(encryption.decrypt(plain), "hello");
});

test("crypto.js round-trips with AAD", () => {
  const sealed = credentialCrypto.encrypt("secret", "gateway");
  assert.equal(credentialCrypto.decrypt(sealed, "gateway"), "secret");
  assert.throws(() => credentialCrypto.decrypt(sealed, "other-domain"));
});

test("encryption decrypt throws on unrecognized formats instead of echoing plaintext", () => {
  assert.throws(() => encryption.decrypt("not-encrypted"), /Decryption failed/);
  assert.throws(() => encryption.decrypt("a:b:c:d"), /Decryption failed/);

  const sealed = encryption.encrypt("legacy-check");
  const [iv, tag, body] = sealed.split(":");
  assert.equal(body.length % 2, 0);

  /* Corrupt 3-part payload must throw (GCM auth failure). */
  const tampered = `${iv}:${tag}:${body.slice(0, -2)}00`;
  assert.throws(() => encryption.decrypt(tampered));

  /* SECURITY: the old one-colon "legacy plaintext" passthrough is gone.
     The legacy AES-256-CBC (2-part) path now fails CLOSED by default: any
     2-part value — including attacker-controlled plaintext like "12:30"
     or even a genuinely valid legacy CBC ciphertext — must throw unless
     ALLOW_LEGACY_CBC_DECRYPT=true is explicitly set. Values are never
     echoed back to the caller. */
  assert.throws(() => encryption.decrypt("12:30"), /Decryption failed/);

  /* Build a genuinely valid legacy AES-256-CBC payload with the active key. */
  const key = Buffer.from(process.env.ENCRYPTION_KEY, "hex");
  const cbcIv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv("aes-256-cbc", key, cbcIv);
  const ciphertext = Buffer.concat([cipher.update("legacy-secret", "utf8"), cipher.final()]);
  const legacyPayload = `${cbcIv.toString("hex")}:${ciphertext.toString("hex")}`;

  const previousFlag = process.env.ALLOW_LEGACY_CBC_DECRYPT;
  try {
    /* Default: even a well-formed legacy CBC value is rejected. */
    delete process.env.ALLOW_LEGACY_CBC_DECRYPT;
    assert.throws(() => encryption.decrypt(legacyPayload), /Decryption failed/);
    assert.throws(() => encryption.decrypt("12:30"), /Decryption failed/);

    /* Explicit migration opt-in: only then does legacy CBC decrypt... */
    process.env.ALLOW_LEGACY_CBC_DECRYPT = "true";
    assert.equal(encryption.decrypt(legacyPayload), "legacy-secret");

    /* ...but even with the opt-in, malformed / non-hex / attacker-controlled
       2-part values still fail closed and are never echoed back. */
    assert.throws(() => encryption.decrypt("zz:nothex"), /Decryption failed/);
    assert.throws(() => encryption.decrypt("12:30"), /Decryption failed/);
  } finally {
    if (previousFlag === undefined) delete process.env.ALLOW_LEGACY_CBC_DECRYPT;
    else process.env.ALLOW_LEGACY_CBC_DECRYPT = previousFlag;
  }
});

/* -------------------------------------------------------------------------- */
/* Two-factor enroll fail-open                                                  */
/* -------------------------------------------------------------------------- */

test("two-factor enroll throws instead of storing a plaintext secret", async () => {
  const prevConfigKey = CONFIG.ENCRYPTION_KEY;
  const prevEnvKey = process.env.ENCRYPTION_KEY;
  CONFIG.ENCRYPTION_KEY = "";
  process.env.ENCRYPTION_KEY = "";
  encryption.resetKeyCache();
  assert.equal(encryption.isConfigured(), false);
  try {
    await assert.rejects(
      () => twoFactor.enroll({ principalType: "user", principalId: "owner@example.com" }),
      (error) => error.status === 500 && error.code === "TWO_FACTOR_ENCRYPTION_NOT_CONFIGURED"
    );
  } finally {
    CONFIG.ENCRYPTION_KEY = prevConfigKey;
    process.env.ENCRYPTION_KEY = prevEnvKey;
    encryption.resetKeyCache();
  }
  assert.equal(encryption.isConfigured(), true);
});

test("two-factor enroll does not store plaintext when encryption is configured", async () => {
  const seen = [];
  const original = pool.getPool();
  pool.setPool({
    query: async () => [],
    queryOne: async () => null,
    withTransaction: async (fn) =>
      fn({
        query: async (sql, params) => {
          seen.push({ sql, params });
          if (String(sql).includes("INSERT INTO two_factor_auth")) return [{ insertId: 1 }, []];
          return [{ affectedRows: 1 }, []];
        },
      }),
  });
  try {
    const result = await twoFactor.enroll({
      principalType: "user",
      principalId: "owner@example.com",
    });
    const insert = seen.find((call) => String(call.sql).includes("INSERT INTO two_factor_auth"));
    assert.ok(insert, "expected an insert into two_factor_auth");
    assert.notEqual(String(insert.params[3]), result.secret, "stored secret must be ciphertext");
    assert.match(String(insert.params[3]), /^[0-9a-f]{24}:[0-9a-f]{32}:/);
  } finally {
    pool.setPool(original);
  }
});

/* -------------------------------------------------------------------------- */
/* Gift-card PIN lockout                                                        */
/* -------------------------------------------------------------------------- */

test("gift-card PIN lockout engages after 5 failures", () => {
  const key = giftCard.giftCardPinAttemptKey(1, 99991);
  giftCard.clearGiftCardPinFailuresKey(key);
  const now = 1_700_000_000_000;
  for (let i = 0; i < 4; i += 1) {
    giftCard.recordGiftCardPinFailureKey(key, now);
  }
  assert.equal(giftCard.isGiftCardPinLockedKey(key, now), false);
  giftCard.recordGiftCardPinFailureKey(key, now);
  assert.equal(
    giftCard.isGiftCardPinLockedKey(key, now),
    true,
    "the 5th failure must lock the card"
  );
  /* Still locked 5 minutes later, released after the 15 minute window. */
  assert.equal(giftCard.isGiftCardPinLockedKey(key, now + 5 * 60 * 1000), true);
  assert.equal(
    giftCard.isGiftCardPinLockedKey(key, now + giftCard.GIFT_CARD_PIN_LOCK_MS + 1),
    false
  );
  giftCard.clearGiftCardPinFailuresKey(key);
});

test("a successful gift-card PIN verify clears the failure count", async () => {
  const bcrypt = require("bcryptjs");
  const hash = await bcrypt.hash("4821", 4);
  const card = {
    id: 99992,
    tenant_id: 1,
    card_number: "GC-LOCKOUT-TEST",
    pin_hash: hash,
    customer_name: null,
    customer_phone: null,
    initial_balance: 10,
    balance: 10,
    currency: "INR",
    status: "active",
    expires_at: null,
    activated_at: new Date(),
    issued_by: null,
    broken_at: null,
    broken_reason: null,
    created_at: new Date(),
    updated_at: new Date(),
  };
  const original = pool.getPool();
  pool.setPool({
    query: async (sql, params) => {
      if (String(sql).includes("FROM gift_cards") && String(sql).includes("pin_locked_until")) {
        return [{ pin_locked_until: null }];
      }
      if (String(sql).includes("FROM gift_cards")) {
        return [card];
      }
      if (String(sql).includes("failed_pin_attempts")) {
        return [{ affectedRows: 1 }];
      }
      return [];
    },
    queryOne: async (sql, params) => {
      const rows = await pool.getPool().query(sql, params);
      return rows.length ? rows[0] : null;
    },
    withTransaction: async (fn) => fn({ query: async () => [{ affectedRows: 1 }, []] }),
  });
  try {
    giftCard.clearGiftCardPinFailures(1, 99992);
    for (let i = 0; i < 4; i += 1) {
      await assert.rejects(() => giftCard.verifyGiftCardPin(1, 99992, "0000"), /Incorrect PIN/);
    }
    assert.equal(giftCard.isGiftCardPinLocked(1, 99992), false);
    await giftCard.verifyGiftCardPin(1, 99992, "4821");
    const state = giftCard.getGiftCardPinAttemptState(1, 99992);
    assert.equal(state.count, 0, "a success must reset the counter");
    giftCard.clearGiftCardPinFailures(1, 99992);
  } finally {
    pool.setPool(original);
  }
});

/* -------------------------------------------------------------------------- */
/* Display board                                                              */
/* -------------------------------------------------------------------------- */

test("display reads carry Cache-Control no-store and are rate limited", () => {
  const source = fs.readFileSync(
    path.join(BACKEND_ROOT, "src", "routes", "display.routes.js"),
    "utf8"
  );
  assert.match(source, /INTENTIONALLY PUBLIC/);
  assert.match(source, /displayLimiter/);
  assert.match(source, /noStore/);
  assert.match(source, /Cache-Control.*no-store/);
  assert.match(source, /max:\s*120/);

  const router = require("../../src/routes/display.routes");
  assert.equal(typeof router.noStore, "function");
  const headers = {};
  let advanced = false;
  router.noStore({}, { setHeader: (name, value) => { headers[name] = value; } }, () => {
    advanced = true;
  });
  assert.equal(advanced, true);
  assert.equal(headers["Cache-Control"], "no-store");
});

/* -------------------------------------------------------------------------- */
/* File sniff                                                                   */
/* -------------------------------------------------------------------------- */

function headerBuffer(bytes, length = 24) {
  const buffer = Buffer.alloc(length);
  Buffer.from(bytes).copy(buffer);
  return buffer;
}

test("magic-byte sniff recognises PNG/JPEG/GIF/WebP/PDF", () => {
  const png = headerBuffer([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const jpg = headerBuffer([0xff, 0xd8, 0xff, 0xe0]);
  const gif = headerBuffer([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
  const webp = Buffer.alloc(24);
  Buffer.from("RIFF").copy(webp);
  Buffer.from("WEBP").copy(webp, 8);
  const pdf = headerBuffer([0x25, 0x50, 0x44, 0x46, 0x2d]);

  assert.equal(fileManager.sniffMime(png), "image/png");
  assert.equal(fileManager.sniffMime(jpg), "image/jpeg");
  assert.equal(fileManager.sniffMime(gif), "image/gif");
  assert.equal(fileManager.sniffMime(webp), "image/webp");
  assert.equal(fileManager.sniffMime(pdf), "application/pdf");
});

test("a mismatched declared MIME is rejected", () => {
  const pdf = headerBuffer([0x25, 0x50, 0x44, 0x46, 0x2d]);
  assert.throws(
    () => fileManager.assertMimeMatchesSniff(pdf, "image/png"),
    (error) => error.status === 400 && error.code === "MIME_MISMATCH"
  );
  /* Matching declaration and octet-stream pass. */
  fileManager.assertMimeMatchesSniff(pdf, "application/pdf");
  fileManager.assertMimeMatchesSniff(pdf, "application/octet-stream");
});

test("uploadFile rejects a spoofed image upload before storing", async () => {
  const pdf = headerBuffer([0x25, 0x50, 0x44, 0x46, 0x2d]);
  await assert.rejects(
    () =>
      fileManager.uploadFile({
        tenantId: 1,
        folder: "",
        name: "evil.png",
        mime: "image/png",
        buffer: pdf,
      }),
    (error) => error.status === 400 && error.code === "MIME_MISMATCH"
  );
});

test("file preview only renders sniffed images inline", () => {
  const source = fs.readFileSync(
    path.join(BACKEND_ROOT, "src", "controllers", "file.controller.js"),
    "utf8"
  );
  assert.match(source, /INLINE_SAFE_MIMES/);
  assert.match(source, /sniffMime/);
  assert.match(source, /attachment/);
});
