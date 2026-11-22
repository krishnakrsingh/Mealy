/**
 * SEC-09 — the deployment refuses placeholder secrets.
 *
 * The default compose file used to start the API with
 * `JWT_SECRET=change-me-in-production` and a zero `ENCRYPTION_KEY`. Anyone who
 * can read the repository could then mint a token for any tenant, and every
 * encrypted identifier was decryptable.
 *
 * These tests pin both halves of the fix:
 *   1. the pure preflight rule (missing, placeholder, short, wrong shape), and
 *   2. the wiring: boot refuses, the CLI refuses, compose has no fallback.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");

const BACKEND_ROOT = path.resolve(__dirname, "..", "..");
const REPO_ROOT = path.resolve(BACKEND_ROOT, "..");

const { checkSecrets, assertSecrets } = require("../../src/config/preflight");

const STRONG_JWT = crypto.randomBytes(32).toString("hex");
const STRONG_KEY = crypto.randomBytes(32).toString("hex");
const OTHER_STRONG_KEY = crypto.randomBytes(32).toString("hex");
const ZERO_KEY = "0".repeat(64);

function env(overrides = {}) {
  return {
    JWT_SECRET: STRONG_JWT,
    ENCRYPTION_KEY: STRONG_KEY,
    ...overrides,
  };
}

test("a real deployment secret pair passes", () => {
  assert.deepEqual(checkSecrets(env()), { ok: true, errors: [] });
});

test("a missing JWT secret is refused", () => {
  const result = checkSecrets(env({ JWT_SECRET: undefined }));
  assert.equal(result.ok, false);
  assert.match(result.errors.join(" "), /JWT_SECRET/);
});

test("the compose default is refused", () => {
  const result = checkSecrets(env({ JWT_SECRET: "change-me-in-production" }));
  assert.equal(result.ok, false);
  assert.match(result.errors.join(" "), /JWT_SECRET/);
});

test("the committed .env placeholder is refused", () => {
  const result = checkSecrets(env({ JWT_SECRET: "change_me_to_a_long_random_string" }));
  assert.equal(result.ok, false);
  assert.match(result.errors.join(" "), /JWT_SECRET/);
});

test("a short JWT secret is refused", () => {
  const result = checkSecrets(env({ JWT_SECRET: "short-but-not-a-placeholder" }));
  assert.equal(result.ok, false);
  assert.match(result.errors.join(" "), /at least 32 characters/);
});

test("an all-zero encryption key is refused", () => {
  const result = checkSecrets(env({ ENCRYPTION_KEY: ZERO_KEY }));
  assert.equal(result.ok, false);
  assert.match(result.errors.join(" "), /ENCRYPTION_KEY/);
});

test("an encryption key of the wrong shape is refused", () => {
  const result = checkSecrets(env({ ENCRYPTION_KEY: "not-a-hex-key" }));
  assert.equal(result.ok, false);
  assert.match(result.errors.join(" "), /64 hex characters/);
});

test("every problem is reported at once", () => {
  const result = checkSecrets({});
  assert.equal(result.ok, false);
  assert.equal(result.errors.length >= 2, true, "JWT and encryption key both missing");
});

test("a configured credential key is validated, an absent one is allowed", () => {
  assert.equal(checkSecrets(env({ CREDENTIAL_ENCRYPTION_KEY: "" })).ok, true);
  assert.equal(checkSecrets(env({ CREDENTIAL_ENCRYPTION_KEY: OTHER_STRONG_KEY })).ok, true);

  const placeholder = checkSecrets(env({ CREDENTIAL_ENCRYPTION_KEY: ZERO_KEY }));
  assert.equal(placeholder.ok, false);
  assert.match(placeholder.errors.join(" "), /CREDENTIAL_ENCRYPTION_KEY/);
});

test("reusing the encryption key as the credential key is refused (domain separation)", () => {
  const reused = checkSecrets(env({ CREDENTIAL_ENCRYPTION_KEY: STRONG_KEY }));
  assert.equal(reused.ok, false);
  assert.match(reused.errors.join(" "), /different/);
});

test("assertSecrets throws a structured error", () => {
  assert.throws(
    () => assertSecrets({ JWT_SECRET: "change-me-in-production", ENCRYPTION_KEY: ZERO_KEY }),
    (error) => error.code === "INSECURE_CONFIG" && error.errors.length === 2
  );
});

test("the API boot runs the preflight before loading the app", () => {
  const index = fs.readFileSync(path.join(BACKEND_ROOT, "index.js"), "utf8");

  const preflightAt = index.indexOf("checkSecrets(process.env)");
  const appAt = index.indexOf('require("./src/app")');

  assert.notEqual(preflightAt, -1, "index.js must check the secrets");
  assert.notEqual(appAt, -1, "index.js must load the app");
  assert.ok(preflightAt < appAt, "the check must run before the app is loaded");
  assert.match(index, /process\.exit\(1\)/, "an insecure configuration must stop the process");
});

test("the preflight CLI refuses placeholders and accepts generated secrets", () => {
  const script = path.join(BACKEND_ROOT, "scripts", "preflight.js");

  // The CLI inherits the real process environment. Pin every secret the
  // preflight validates so the result depends only on the values under test —
  // an inherited CREDENTIAL_ENCRYPTION_KEY (or a database password placeholder)
  // from the deploy shell must not decide the outcome of this test.
  assert.throws(
    () =>
      execFileSync(process.execPath, [script], {
        env: {
          ...process.env,
          JWT_SECRET: "change-me-in-production",
          ENCRYPTION_KEY: ZERO_KEY,
          CREDENTIAL_ENCRYPTION_KEY: OTHER_STRONG_KEY,
        },
        stdio: "pipe",
      }),
    (error) => error.status !== 0,
    "a placeholder must exit non-zero"
  );

  const output = execFileSync(process.execPath, [script], {
    env: {
      ...process.env,
      JWT_SECRET: STRONG_JWT,
      ENCRYPTION_KEY: STRONG_KEY,
      CREDENTIAL_ENCRYPTION_KEY: OTHER_STRONG_KEY,
    },
    encoding: "utf8",
  });
  assert.match(output, /Deployment secrets OK/);
});

test("compose has no fallback secret", () => {
  const compose = fs.readFileSync(path.join(REPO_ROOT, "docker-compose.yml"), "utf8");

  assert.doesNotMatch(compose, /change-me-in-production/, "no forgeable JWT default");
  assert.doesNotMatch(compose, /0000{10,}/, "no zero encryption key");
  assert.match(compose, /JWT_SECRET: \$\{JWT_SECRET:\?/, "compose must require JWT_SECRET");
  assert.match(
    compose,
    /ENCRYPTION_KEY: \$\{ENCRYPTION_KEY:\?/,
    "compose must require ENCRYPTION_KEY"
  );
});

test("the example environment ships no working secret", () => {
  for (const file of [
    path.join(REPO_ROOT, ".env.example"),
    path.join(BACKEND_ROOT, ".env.example"),
  ]) {
    const text = fs.readFileSync(file, "utf8");
    const line = text.split(/\r?\n/).find((entry) => entry.startsWith("JWT_SECRET="));
    assert.ok(line, `${path.basename(file)} must document JWT_SECRET`);
    assert.equal(
      line.trim(),
      "JWT_SECRET=",
      `${path.basename(file)} must not ship a usable JWT secret`
    );
  }
});
