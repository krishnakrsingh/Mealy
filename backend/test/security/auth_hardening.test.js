/**
 * Auth hardening regression tests.
 *
 * Covers the BLOCKER fixes: refresh rotation + reuse detection,
 * 2FA brute-force lock + single-use challenges + recovery expiry,
 * tenant-scoped password resets, 2FA fail-closed, shared hashToken, and
 * reset-token log scrubbing.
 */
"use strict";

const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "..", "..", ".env") });
process.env.DATABASE_URL = process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";
process.env.FRONTEND_DOMAIN_COOKIE = process.env.FRONTEND_DOMAIN_COOKIE || "localhost";
process.env.COOKIE_EXPIRY = process.env.COOKIE_EXPIRY || "900000";
process.env.COOKIE_EXPIRY_REFRESH = process.env.COOKIE_EXPIRY_REFRESH || "2592000000";
process.env.JWT_EXPIRY = process.env.JWT_EXPIRY || "15m";
process.env.JWT_EXPIRY_REFRESH = process.env.JWT_EXPIRY_REFRESH || "30d";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");

const { setConnectionFactory } = require("../../src/config/mysql.db");
const pool = require("../../src/db/pool");
const auth = require("../../src/controllers/auth.controller");
const twoFactor = require("../../src/services/two_factor.service");
const idleTimeout = require("../../src/services/idle_timeout.service");
const jwt = require("../../src/utils/jwt");
const { scrubPasswordResetPath: scrubErrors } = require("../../src/utils/errors");
const { scrubPasswordResetPath: scrubLogger } = require("../../src/middlewares/request_logger.middleware");
const { hashToken } = require("../../src/services/auth.service");

function restorePool(original) {
  return () => pool.setPool(original);
}

function fakeResponse() {
  return {
    statusCode: null,
    body: null,
    cookies: [],
    cleared: [],
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    cookie(name, value, options) {
      this.cookies.push({ name, value, options });
      return this;
    },
    clearCookie(name) {
      this.cleared.push(name);
      return this;
    },
  };
}

const PAYLOAD = { user_id: 1, tenant_id: 7, username: "alice", name: "Alice", role: "admin", tokenVersion: 1 };

test("logger scrubs the reset-password token from paths", () => {
  assert.equal(scrubLogger("/api/v1/auth/reset-password/abc123token"), "/api/v1/auth/reset-password/[redacted]");
  assert.equal(scrubErrors("/api/v1/auth/reset-password/abc123token?x=1"), "/api/v1/auth/reset-password/[redacted]?x=1");
  assert.equal(scrubLogger("/api/v1/auth/signin"), "/api/v1/auth/signin");
});

test("a consumed 2FA challenge cannot be verified again", async (t) => {
  installPoolStub(t);
  const token = twoFactor.generateChallengeToken({ username: "alice", tenant_id: 7, role: "admin" });
  const decoded = twoFactor.verifyChallengeToken(token);
  assert.ok(decoded.jti, "challenge must carry a jti");
  twoFactor.revokeChallenge(decoded.jti);
  assert.throws(() => twoFactor.verifyChallengeToken(token), /challenge/i);
});

test("five failed second-factor attempts lock the principal", async (t) => {
  const original = pool.getPool();
  pool.setPool({
    query: async (sql) => {
      if (/SELECT id, principal_type, principal_id, tenant_id, secret, status/.test(sql)) {
        return [{ id: 1, principal_type: "user", principal_id: "lockuser", tenant_id: 7, secret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", status: "enabled", confirmed_at: null, enabled_at: null, last_used_at: null }];
      }
      return [];
    },
    queryOne: async (sql) => {
      if (/FROM two_factor_auth/.test(sql)) {
        return { id: 1, principal_type: "user", principal_id: "lockuser", tenant_id: 7, secret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", status: "enabled", confirmed_at: null, enabled_at: null, last_used_at: null };
      }
      return null;
    },
    withTransaction: async (fn) => fn({ query: async () => [[], []] }),
  });
  t.after(restorePool(original));

  for (let i = 0; i < 5; i += 1) {
    await assert.rejects(
      () => twoFactor.verifySecondFactor({ principalType: "user", principalId: "lockuser", code: "000000" }),
      (error) => error.code === "INVALID_TWO_FACTOR"
    );
  }
  await assert.rejects(
    () => twoFactor.verifySecondFactor({ principalType: "user", principalId: "lockuser", code: "000000" }),
    (error) => error.code === "TWO_FACTOR_LOCKED"
  );
});

test("recovery consumption enforces the expires_at column when present", async (t) => {
  const original = pool.getPool();
  const seenSql = [];
  pool.setPool({
    query: async () => [],
    queryOne: async () => null,
    withTransaction: async (fn) => fn({
      query: async (sql) => {
        seenSql.push(sql);
        if (/SELECT id FROM two_factor_recovery_codes/.test(sql)) return [[{ id: 7 }], []];
        return [{ affectedRows: 1 }, []];
      },
    }),
  });
  t.after(restorePool(original));

  const used = await twoFactor.consumeRecoveryCode({ principalType: "user", principalId: "alice", code: "ABCDE-12345" });
  assert.equal(used, true);
  assert.ok(seenSql.some((sql) => /expires_at/.test(sql)), "recovery lookup must filter on expires_at");
});

function installConnStub(t, handler) {
  const calls = [];
  setConnectionFactory(async () => ({
    async query(sql, params) {
      calls.push({ sql: String(sql), params });
      return handler(String(sql), params, calls);
    },
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
  }));
  t.after(() => setConnectionFactory(null));
  return calls;
}

function installPoolStub(t) {
  const original = pool.getPool();
  pool.setPool({
    query: async () => [],
    queryOne: async () => null,
    withTransaction: async (fn) => fn({ query: async () => [[], []], beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {} }),
  });
  t.after(restorePool(original));
}

function refreshReq(refreshToken) {
  return {
    cookies: { refreshToken },
    headers: {},
    body: {},
    ip: "127.0.0.1",
    connection: { remoteAddress: "127.0.0.1" },
    useragent: { platform: "linux", browser: "chrome" },
    __: (key) => key,
  };
}

test("refresh rotates the token and hashes both halves", async (t) => {
  installPoolStub(t);
  const oldToken = jwt.generateRefreshToken(PAYLOAD);
  const calls = installConnStub(t, (sql) => {
    if (/from\s+refresh_tokens/i.test(sql) && /where\s+refresh_token/i.test(sql)) {
      return [[{ username: "alice", refresh_token: hashToken(oldToken), tenant_id: 7, device_id: 1, device_ip: "127.0.0.1", device_name: "linux", device_location: null, created_at: new Date(), expiry: new Date(Date.now() + 86400000), idle_last_seen_at: new Date() }], []];
    }
    if (/from\s+tenants/i.test(sql)) return [[{ id: 7, hasTrial: 0, is_active: 1, token_version: 1 }], []];
    if (/from\s+users\s+u/i.test(sql)) {
      return [[{ user_id: 1, username: "alice", name: "Alice", role: "admin", scope: "POS", tenant_id: 7, is_active: 1, token_version: 1, planFeatures: JSON.stringify(["POS"]), plan_features: JSON.stringify(["POS"]) }], []];
    }
    return [[], []];
  });

  const res = fakeResponse();
  await auth.getNewAccessToken(refreshReq(oldToken), res);
  assert.equal(res.statusCode, 200);

  // AUTH-10: session tokens are delivered ONLY via Set-Cookie HttpOnly cookies.
  // Echoing them in the JSON body would let any script on the SPA origin read
  // them, defeating the HttpOnly protection.
  assert.equal(res.body.newRefreshToken, undefined, "raw refresh token must not appear in the JSON body");
  assert.equal(res.body.accessToken, undefined, "raw access token must not appear in the JSON body");
  assert.ok(!JSON.stringify(res.body).includes(oldToken), "the presented refresh token must not be echoed in the JSON body");

  const accessCookie = res.cookies.find((c) => c.name === "accessToken");
  const refreshCookie = res.cookies.find((c) => c.name === "refreshToken");
  assert.ok(accessCookie?.value, "the new access token must be set as a cookie");
  assert.ok(refreshCookie?.value, "the new refresh token must be set as a cookie");
  assert.equal(accessCookie.options?.httpOnly, true, "access cookie must be HttpOnly");
  assert.equal(refreshCookie.options?.httpOnly, true, "refresh cookie must be HttpOnly");
  const newRefreshToken = refreshCookie.value;
  assert.notEqual(newRefreshToken, oldToken, "rotation must mint a new refresh token");

  const del = calls.find((c) => /DELETE FROM refresh_tokens/.test(c.sql));
  const ins = calls.find((c) => /INSERT INTO refresh_tokens/.test(c.sql));
  const tomb = calls.find((c) => /INSERT INTO refresh_token_tombstones/.test(c.sql));
  assert.ok(del, "rotation must delete the old row");
  assert.ok(ins, "rotation must insert the new row");
  assert.ok(tomb, "rotation must tombstone the old hash");
  assert.equal(del.params[1], hashToken(oldToken));
  assert.equal(ins.params[2], hashToken(newRefreshToken));
  assert.notEqual(ins.params[2], newRefreshToken, "new token must be stored hashed");
});

test("refresh accepts the token only from the HttpOnly cookie", () => {
  const { hasRefreshToken } = require("../../src/middlewares/auth.middleware");
  const token = jwt.generateRefreshToken(PAYLOAD);

  // AUTH-11: a validly signed refresh token placed in a header or body must
  // still be rejected — the browser clients send it only in the HttpOnly cookie.
  const smuggled = [
    { cookies: {}, headers: { "x-refresh-token": token }, body: {}, __: (k) => k },
    { cookies: {}, headers: {}, body: { refreshToken: token }, __: (k) => k },
  ];
  for (const req of smuggled) {
    const res = fakeResponse();
    let nextCalled = false;
    hasRefreshToken(req, res, () => { nextCalled = true; });
    assert.equal(res.statusCode, 401, "a refresh token outside the cookie must not authenticate");
    assert.equal(nextCalled, false, "a smuggled refresh token must never reach the controller");
  }

  // The cookie path still works, and the raw token reaches the controller only
  // through req.refreshToken — it is never written back into a response body.
  const req = { cookies: { refreshToken: token }, headers: {}, body: {}, __: (k) => k };
  const res = fakeResponse();
  let nextCalled = false;
  hasRefreshToken(req, res, () => { nextCalled = true; });
  assert.equal(nextCalled, true, "a valid cookie token must pass the refresh gate");
  assert.equal(req.refreshToken, token);
  assert.equal(res.body, null, "the refresh gate must not echo the token into the body");
});

test("a superseded token replay revokes all sessions", async (t) => {
  installPoolStub(t);
  const oldToken = jwt.generateRefreshToken(PAYLOAD);
  const calls = installConnStub(t, (sql) => {
    if (/FROM refresh_tokens/.test(sql) && /WHERE refresh_token/.test(sql)) return [[], []];
    if (/FROM refresh_token_tombstones/.test(sql)) return [[{ username: "alice", tenant_id: 7 }], []];
    return [[], []];
  });

  const res = fakeResponse();
  await auth.getNewAccessToken(refreshReq(oldToken), res);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.code, "REFRESH_TOKEN_REUSE");
  assert.ok(calls.some((c) => /DELETE FROM refresh_tokens WHERE username/.test(c.sql)), "reuse must revoke all user sessions");
});

test("a stale token_version cannot refresh", async (t) => {
  installPoolStub(t);
  const oldToken = jwt.generateRefreshToken(PAYLOAD);
  installConnStub(t, (sql) => {
    if (/from\s+refresh_tokens/i.test(sql) && /where\s+refresh_token/i.test(sql)) {
      return [[{ username: "alice", refresh_token: hashToken(oldToken), tenant_id: 7, device_id: 1, device_ip: "127.0.0.1", device_name: "linux", device_location: null, created_at: new Date(), expiry: new Date(Date.now() + 86400000), idle_last_seen_at: new Date() }], []];
    }
    if (/from\s+tenants/i.test(sql)) return [[{ id: 7, hasTrial: 0, is_active: 1, token_version: 99 }], []];
    return [[], []];
  });

  const res = fakeResponse();
  await auth.getNewAccessToken(refreshReq(oldToken), res);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.code, "TOKEN_VERSION_MISMATCH");
});

test("sign-in fails closed when the 2FA status lookup errors", async (t) => {
  const original = pool.getPool();
  pool.setPool({
    query: async () => { throw new Error("db down"); },
    queryOne: async () => { throw new Error("db down"); },
    withTransaction: async (fn) => fn({ query: async () => [[], []] }),
  });
  t.after(restorePool(original));
  const bcrypt = require("bcryptjs");
  const hash = bcrypt.hashSync("password123", 4);
  installConnStub(t, (sql) => {
    if (/FROM users u/i.test(sql)) {
      return [[{ user_id: 1, username: "alice", password: hash, name: "Alice", role: "admin", photo: null, designation: null, phone: null, email: null, scope: "POS", tenant_id: 7, tenant_name: "R1", is_active: 1, payment_gateway_product_id: null, token_version: 1, plan_title: null, is_trial: null, trial_days: null, features_description: null, features: JSON.stringify(["POS"]) }], []];
    }
    return [[], []];
  });

  const req = { body: { username: "alice", password: "password123" }, ip: "127.0.0.1", connection: { remoteAddress: "127.0.0.1" }, get: () => null, useragent: { platform: "linux", browser: "chrome" }, __: (k) => k };
  const res = fakeResponse();
  await assert.rejects(() => auth.signIn(req, res), (error) => error && error.status === 500, "2FA lookup failure must not mint a session");
  assert.notEqual(res.statusCode, 200);
});

test("password reset requires a tenant hint for a shared username", async (t) => {
  installConnStub(t, (sql) => {
    if (/FROM users u/i.test(sql)) {
      return [[
        { username: "admin", tenant_id: 1, tenant_name: "Alpha" },
        { username: "admin", tenant_id: 2, tenant_name: "Beta" },
      ], []];
    }
    return [[], []];
  });

  const req = { body: { username: "admin" }, query: {}, __: (k) => k };
  const res = fakeResponse();
  await auth.forgotPassword(req, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.code, "TENANT_REQUIRED");
});

test("reset with a tenant hint scopes the lookup to that tenant", async (t) => {
  const calls = installConnStub(t, (sql) => {
    if (/SELECT rt\.username/.test(sql)) {
      return [[
        { username: "admin", tenant_id: 1, tenant_name: "Alpha", reset_token: "h", expires_at: new Date(Date.now() + 60000) },
        { username: "admin", tenant_id: 2, tenant_name: "Beta", reset_token: "h", expires_at: new Date(Date.now() + 60000) },
      ], []];
    }
    if (/DELETE FROM refresh_tokens/.test(sql)) return [[], []];
    if (/UPDATE users/.test(sql)) return [[], []];
    // AUTH-16: the token is now consumed atomically with a conditional DELETE
    // that must report exactly one affected row before the password changes.
    if (/DELETE FROM reset_password_tokens/.test(sql)) return [{ affectedRows: 1 }, []];
    return [[], []];
  });

  const token = "reset-token-tenant-scoped";
  const req = { params: { token }, body: { password: "NewPass123!", tenant_id: 2 }, query: {}, __: (k) => k };
  const res = fakeResponse();
  await auth.resetPassword(req, res);
  assert.equal(res.statusCode, 200);
  const consume = calls.find((c) => /DELETE FROM reset_password_tokens/.test(c.sql));
  assert.ok(consume, "reset must atomically consume the token (single-use guard)");
  assert.match(consume.sql, /expires_at\s*>/, "consume must reject expired tokens");
  assert.equal(
    consume.params[0],
    crypto.createHash("sha256").update(token).digest("hex"),
    "consume must use the hashed reset token"
  );
  const upd = calls.find((c) => /UPDATE users/.test(c.sql));
  assert.ok(upd, "password update must run for the hinted tenant");
  assert.equal(upd.params[2], 2, "password update must be scoped by tenant_id");
});

test("getSession and getDevices resolve via the shared hashToken", async (t) => {
  const original = pool.getPool();
  const token = "some-refresh-token-value";
  pool.setPool({
    query: async (sql, params) => {
      assert.equal(params[0], hashToken(token), "getSession must hash the raw token");
      return [{ username: "alice", tenant_id: 7 }];
    },
    queryOne: async (sql, params) => {
      assert.equal(params[0], hashToken(token), "getSession must hash the raw token");
      return { username: "alice", tenant_id: 7 };
    },
    withTransaction: async (fn) => fn({ query: async () => [[], []] }),
  });
  t.after(restorePool(original));
  const session = await idleTimeout.getSession(token);
  assert.equal(session.username, "alice");

  installConnStub(t, (sql) => {
    if (/FROM refresh_tokens/.test(sql)) return [[{ device_id: 1, refresh_token: hashToken(token), device_ip: "127.0.0.1", device_name: "x", device_location: null, created_at: new Date() }], []];
    return [[], []];
  });
  const req = { user: { username: "alice", tenant_id: 7 }, cookies: { refreshToken: token }, __: (k) => k };
  const res = fakeResponse();
  await auth.getDevices(req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body[0].isMyDevice, true);
});

test("registry mounts two-factor behind the auth limiter", () => {
  const { ROUTES } = require("../../src/routes/registry");
  const entry = ROUTES.find((r) => r.path === "/api/v1/two-factor");
  assert.ok(entry);
  assert.equal(entry.auth, true, "verify-login must be rate-limited like other auth endpoints");
  assert.ok(crypto.randomBytes(1));
});
