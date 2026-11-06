/**
 * Secret-handling regression test.
 *
 * Rules enforced:
 *   1. No response builder returns decrypted credential material.
 *   2. No secret is written to the log.
 *   3. No `.env` file in the repository contains a real-looking secret.
 *   4. The credential helpers never fall back to a hard-coded key.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const { BACKEND_ROOT, SRC_DIR, walkFiles, rel } = require("./_scanner");

/* -------------------------------------------------------------------------- */
/* 1. Responses must not carry credentials                                     */
/* -------------------------------------------------------------------------- */

/**
 * Names that must never appear as a *returned* value.
 */
const SECRET_NAMES = [
  "secret_key",
  "secretKey",
  "webhook_secret",
  "webhookSecret",
  "client_secret",
  "clientSecret",
  "private_key",
  "privateKey",
  "api_key",
  "apiKey",
  "auth_token",
  "authToken",
  "key_secret",
  "keySecret",
  "account_sid",
  "accountSid",
  "password",
];

/**
 * The only sanctioned way to hand credential material back to a browser is
 * `sanitizeCredentialsForUI()`, which replaces every value with the literal
 * "configured".
 */
const SANITIZER = /sanitizeCredentialsForUI\s*\(/;

test("no controller returns decrypted credentials", () => {
  const violations = [];

  for (const file of walkFiles(path.join(SRC_DIR, "controllers"))) {
    const key = rel(file);
    const source = fs.readFileSync(file, "utf8");
    const lines = source.split(/\r?\n/);

    lines.forEach((line, index) => {
      const match = line.match(/res\.(?:status\([^)]*\)\.)?json\s*\(/);
      if (!match) return;

      // Extract the exact JSON payload (up to the matching close paren).
      const start = line.indexOf(match[0]) + match[0].length;
      let depth = 1;
      let end = start;
      let quote = null;
      for (let i = start; i < line.length; i += 1) {
        const ch = line[i];
        if (quote) {
          if (ch === "\\") { i += 1; continue; }
          if (ch === quote) quote = null;
          continue;
        }
        if (ch === '"' || ch === "'" || ch === "`") { quote = ch; continue; }
        if (ch === "(" || ch === "{" || ch === "[") depth += 1;
        if (ch === ")" || ch === "}" || ch === "]") depth -= 1;
        if (depth === 0) { end = i; break; }
      }
      let payload = line.slice(start, end);
      for (let i = index + 1; i < lines.length && payload.includes("{") === false; i += 1) {
        payload += ` ${lines[i]}`;
      }

      for (const name of SECRET_NAMES) {
        // Only a literal object key counts: `secret_key: <value>`.
        const keyRe = new RegExp(`[{,]\\s*"?${name}"?\\s*:`, "i");
        if (!keyRe.test(payload)) continue;
        if (SANITIZER.test(payload)) continue;
        violations.push(`${key}:${index + 1} â€” ${line.trim()}`);
      }
    });
  }

  assert.deepEqual(
    violations,
    [],
    `Controller response may carry credential material:\n${violations.join("\n")}\n\n` +
      "Use sanitizeCredentialsForUI() (src/utils/encryptCredentials.js) before returning credentials."
  );
});

test("credential services expose metadata, not secrets", () => {
  const service = fs.readFileSync(path.join(SRC_DIR, "services", "payment.service.js"), "utf8");

  // The metadata query must not select the credential column.
  const metaQuery = service.match(/SELECT[\s\S]*?FROM gateway_credentials[\s\S]*?`/i);
  assert.ok(metaQuery, "expected a gateway_credentials metadata query");
  assert.ok(
    !/^\s*credentials\s*,/im.test(metaQuery[0]) && !/,\s*credentials\s*$/im.test(metaQuery[0]),
    "the gateway credential metadata query must not select the `credentials` column"
  );

  // The decrypted accessor must be documented as internal-only.
  assert.ok(
    /NEVER expose the result to the\s+browser|NEVER expose/i.test(service),
    "getGatewayCredentialsDB must document that it must never be returned to a client"
  );
});

test("the superadmin gateway listing is sanitised", () => {
  const controller = fs.readFileSync(
    path.join(SRC_DIR, "controllers", "superadmin.controller.js"),
    "utf8"
  );
  const activate = controller.match(/exports\.activatePaymentGateway[\s\S]*?\n};/);
  assert.ok(activate, "expected an activatePaymentGateway controller");
  assert.ok(
    SANITIZER.test(activate[0]),
    "activatePaymentGateway must sanitise the credentials it returns"
  );
});

/* -------------------------------------------------------------------------- */
/* 2. Secrets must never be logged                                             */
/* -------------------------------------------------------------------------- */

test("no credential material is written to the log", () => {
  const violations = [];

  for (const file of walkFiles(SRC_DIR)) {
    const key = rel(file);
    const source = fs.readFileSync(file, "utf8");
    const lines = source.split(/\r?\n/);

    lines.forEach((line, index) => {
      const match = line.match(/console\.(log|info|warn|error|debug)\s*\(/);
      if (!match) return;

      // The full call, so we can see which arguments are values and which are
      // just message text.
      const start = line.indexOf(match[0]) + match[0].length;
      let depth = 1;
      let end = start;
      let quote = null;
      for (let i = start; i < line.length; i += 1) {
        const ch = line[i];
        if (quote) {
          if (ch === "\\") { i += 1; continue; }
          if (ch === quote) quote = null;
          continue;
        }
        if (ch === '"' || ch === "'" || ch === "`") { quote = ch; continue; }
        if (ch === "(" || ch === "{" || ch === "[") depth += 1;
        if (ch === ")" || ch === "}" || ch === "]") depth -= 1;
        if (depth === 0) { end = i; break; }
      }
      const call = line.slice(start, end);

      // Remove the string literals â€” only real values are interesting.
      const withoutStrings = call.replace(/("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)/g, '""');

      for (const name of SECRET_NAMES) {
        if (!new RegExp(`\\b${name}\\b`, "i").test(withoutStrings)) continue;
        violations.push(`${key}:${index + 1} â€” ${line.trim()}`);
      }

      // Logging a whole row/object that carries credentials.
      if (
        /credential/i.test(call) &&
        /\b(existing|creds|credentials|record|row|payload|body|config)\b/i.test(withoutStrings)
      ) {
        violations.push(`${key}:${index + 1} â€” ${line.trim()}`);
      }
    });
  }

  assert.deepEqual(
    violations,
    [],
    `Credential material may be logged:\n${violations.join("\n")}`
  );
});

/* -------------------------------------------------------------------------- */
/* 3. Environment files                                                        */
/* -------------------------------------------------------------------------- */

/** A secret-looking value: a long token that is not a placeholder. */
const REAL_SECRET =
  /(sk_live_[A-Za-z0-9]{16,}|sk_test_[A-Za-z0-9]{16,}|rk_live_[A-Za-z0-9]{16,}|whsec_[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,})/;

/** Values that are obviously placeholders. */
const PLACEHOLDER = /(your|example|placeholder|changeme|replace|dummy|test|xxx|<|\$\{|process\.env|generate)/i;

test("no committed .env file contains a real-looking secret", () => {
  const candidates = [];

  const walk = (dir, depth = 0) => {
    if (depth > 3 || !fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === ".git") continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
        continue;
      }
      if (!/\.env($|\.)/.test(entry.name)) continue;
      if (/\.example$|\.sample$|\.template$/.test(entry.name)) continue;
      candidates.push(full);
    }
  };
  walk(BACKEND_ROOT);
  walk(path.join(BACKEND_ROOT, "..", "frontend"));

  const violations = [];
  for (const file of candidates) {
    const source = fs.readFileSync(file, "utf8");
    source.split(/\r?\n/).forEach((line, index) => {
      const match = line.match(REAL_SECRET);
      if (!match) return;
      if (PLACEHOLDER.test(line)) return;
      violations.push(`${path.relative(BACKEND_ROOT, file)}:${index + 1} â€” ${line.trim()}`);
    });
  }

  assert.deepEqual(
    violations,
    [],
    `A committed .env file contains a real-looking secret:\n${violations.join("\n")}`
  );
});

test("the encryption helpers refuse to run without a configured key", () => {
  const cryptoModule = require(path.join(SRC_DIR, "utils", "crypto.js"));
  const encryption = require(path.join(SRC_DIR, "utils", "encryption.js"));

  const previous = process.env.CREDENTIAL_ENCRYPTION_KEY;
  delete process.env.CREDENTIAL_ENCRYPTION_KEY;
  cryptoModule.resetKeyCache();
  try {
    assert.equal(cryptoModule.isConfigured(), false);
    assert.throws(() => cryptoModule.encrypt("x"), /CREDENTIAL_ENCRYPTION_KEY/);
  } finally {
    if (previous === undefined) delete process.env.CREDENTIAL_ENCRYPTION_KEY;
    else process.env.CREDENTIAL_ENCRYPTION_KEY = previous;
    cryptoModule.resetKeyCache();
  }

  assert.ok(typeof encryption.isConfigured === "function");
});

test("credential encryption round-trips and is authenticated", () => {
  const cryptoModule = require(path.join(SRC_DIR, "utils", "crypto.js"));
  const previous = process.env.CREDENTIAL_ENCRYPTION_KEY;
  // A deterministic 32-byte key for the test only.
  process.env.CREDENTIAL_ENCRYPTION_KEY = "a".repeat(64);
  cryptoModule.resetKeyCache();
  try {
    const sealed = cryptoModule.encrypt("super-secret-value");
    assert.ok(sealed.iv && sealed.content && sealed.tag, "expected iv/content/tag");
    assert.equal(cryptoModule.decrypt(sealed), "super-secret-value");
    assert.notEqual(sealed.content, "super-secret-value");

    // Tampering must be detected (AES-GCM auth tag).
    const head = sealed.content.slice(0, 2);
    const tamperedContent = (head === "00" ? "11" : "00") + sealed.content.slice(2);
    assert.notEqual(tamperedContent, sealed.content, "the tamper must change the ciphertext");
    const tampered = { ...sealed, content: tamperedContent };
    assert.throws(() => cryptoModule.decrypt(tampered));
  } finally {
    if (previous === undefined) delete process.env.CREDENTIAL_ENCRYPTION_KEY;
    else process.env.CREDENTIAL_ENCRYPTION_KEY = previous;
    cryptoModule.resetKeyCache();
  }
});

test("no source file hard-codes an encryption key", () => {
  const violations = [];
  for (const file of walkFiles(SRC_DIR)) {
    const key = rel(file);
    const source = fs.readFileSync(file, "utf8");
    const lines = source.split(/\r?\n/);
    lines.forEach((line, index) => {
      if (!/ENCRYPTION_KEY|CREDENTIAL_ENCRYPTION_KEY/.test(line)) return;
      if (/process\.env|CONFIG\.|require\(/.test(line)) return;
      if (line.includes("`") || line.includes('"') || line.includes("'")) {
        // A literal value on the same line as the key name is suspicious.
        if (/=\s*["'][^"']{8,}["']/.test(line)) {
          violations.push(`${key}:${index + 1} â€” ${line.trim()}`);
        }
      }
    });
  }
  assert.deepEqual(violations, [], `Hard-coded encryption key:\n${violations.join("\n")}`);
});
