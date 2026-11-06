/**
 * Token typing and platform privilege regression test.
 *
 * Covers three defects that shared one root cause — a token was identified by
 * its expiry rather than by what it was minted for:
 *
 *   1. Access and refresh tokens were interchangeable, so a 30-day refresh
 *      token worked as an API credential and the 15-minute access expiry was
 *      decorative.
 *   2. The 2FA challenge token was a full access token, rejected only because
 *      it happened to lack `tokenVersion`.
 *   3. `isSuperAdmin` granted platform access to any principal whose *username*
 *      existed in `superadmins`, so a tenant user named like a superadmin was a
 *      full platform takeover.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const path = require("path");
const jsonwebtoken = require("jsonwebtoken");

const { createDbStub, installStub, uninstallStub, BACKEND_ROOT } = require("../integration/_db-stub");

const TENANT_ID = 42;
const TENANT_USER = "cashier";
const SUPERADMIN_EMAIL = "owner@restropro.example";
const SUPERADMIN_NAME = "Platform Owner";

/**
 * A live tenant, and a superadmin row whose e-mail is deliberately the same
 * string that the attacker will use as a username.
 */
function rules() {
  return [
    {
      match: /FROM\s+tenants\s+where\s+id\s*=/i,
      rows: [{ id: TENANT_ID, is_active: 1, hasTrial: 0, token_version: 0 }],
    },
    {
      match: /FROM\s+users\s+u/i,
      rows: [
        {
          username: TENANT_USER,
          role: "admin",
          scope: "POS",
          plan_features: JSON.stringify(["POS", "ORDERS"]),
          is_active: 1,
          name: "Cashier",
        },
      ],
    },
    {
      match: /FROM\s+superadmins/i,
      rows: [{ email: SUPERADMIN_EMAIL, password: "x", name: SUPERADMIN_NAME }],
    },
  ];
}

async function request(options) {
  const app = require(path.join(BACKEND_ROOT, "src", "app.js"));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  try {
    const headers = { ...(options.headers || {}) };
    if (options.token) {
      const csrf = "d".repeat(64);
      headers.Cookie = `accessToken=${options.token}; restroprosaas__csrf=${csrf}`;
      headers["X-CSRF-Token"] = csrf;
    }

    return await new Promise((resolve, reject) => {
      const req = http.request(
        { host: "127.0.0.1", port, method: options.method, path: options.path, headers },
        (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            let body = text;
            try {
              body = text ? JSON.parse(text) : null;
            } catch (e) {
              /* keep raw */
            }
            resolve({ status: res.statusCode, body });
          });
        }
      );
      req.on("error", reject);
      req.end();
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

let stub;
let jwt;
let twoFactor;
let CONFIG;

test.before(() => {
  stub = createDbStub({ rules: rules() });
  installStub(stub);

  // Required after the stub is installed: src/config/mysql.db.js builds its
  // pool at module load, and _db-stub loads .env first.
  jwt = require(path.join(BACKEND_ROOT, "src", "utils", "jwt.js"));
  twoFactor = require(path.join(BACKEND_ROOT, "src", "services", "two_factor.service.js"));
  CONFIG = require(path.join(BACKEND_ROOT, "src", "config")).CONFIG;
});

test.after(() => uninstallStub());

test.beforeEach(() => {
  stub.reset();
  stub.setRules(rules());
});

/* -------------------------------------------------------------------------- */
/* Token typing                                                                */
/* -------------------------------------------------------------------------- */

const sessionPayload = () => ({
  tenant_id: TENANT_ID,
  username: TENANT_USER,
  name: "Cashier",
  role: "admin",
  tokenVersion: 0,
});

test("an access token verifies as an access token", () => {
  const token = jwt.generateAccessToken(sessionPayload());
  const decoded = jwt.verifyToken(token, "access");
  assert.equal(decoded.username, TENANT_USER);
  assert.equal(decoded.typ, "access");
});

test("an access token is rejected when presented as a refresh token", () => {
  const token = jwt.generateAccessToken(sessionPayload());
  assert.throws(() => jwt.verifyToken(token, "refresh"), /jwt audience invalid/i);
});

test("a refresh token is rejected when presented as an access token", () => {
  const token = jwt.generateRefreshToken(sessionPayload());
  assert.throws(() => jwt.verifyToken(token, "access"), /jwt audience invalid/i);
});

test("a token minted without an audience is rejected", () => {
  // Exactly what every pre-fix token looks like: right secret, right issuer,
  // no audience. It must force a re-login rather than be accepted.
  const legacy = jsonwebtoken.sign(sessionPayload(), CONFIG.JWT_SECRET, {
    expiresIn: "1h",
    issuer: CONFIG.FRONTEND_DOMAIN_COOKIE,
  });
  assert.throws(() => jwt.verifyToken(legacy, "access"), /jwt audience invalid/i);
});

test("a 2FA challenge token is rejected as an access token", () => {
  const challenge = twoFactor.generateChallengeToken(sessionPayload());
  assert.throws(() => jwt.verifyToken(challenge, "access"), /jwt audience invalid/i);
  // ...but it is still a valid challenge, so the 2FA step keeps working.
  assert.equal(twoFactor.verifyChallengeToken(challenge).pending_two_factor, true);
});

/* -------------------------------------------------------------------------- */
/* Platform privilege                                                          */
/* -------------------------------------------------------------------------- */

test("a tenant user whose username matches a superadmin cannot reach /superadmin", async () => {
  const forged = jwt.generateAccessToken({
    tenant_id: TENANT_ID,
    username: SUPERADMIN_EMAIL, // the exploit
    name: "Cashier",
    role: "admin",
    tokenVersion: 0,
  });

  const res = await request({
    method: "GET",
    path: "/api/v1/superadmin/dashboard",
    token: forged,
  });

  assert.equal(res.status, 403);
  assert.equal(res.body.code, "NOT_SUPERADMIN");
});

test("a real superadmin token passes the platform guard", async () => {
  const token = jwt.generateAccessToken({
    username: SUPERADMIN_EMAIL,
    name: SUPERADMIN_NAME,
    role: "superadmin",
  });

  const res = await request({
    method: "GET",
    path: "/api/v1/superadmin/dashboard",
    token,
  });

  // The stub returns no rows for the dashboard aggregates, so the controller
  // may still fail — but it must never be the guard that stops it.
  assert.notEqual(res.status, 401, "the platform guard rejected a real superadmin");
  assert.notEqual(res.status, 403, "the platform guard rejected a real superadmin");
});

test("a refresh token in the accessToken cookie is rejected", async () => {
  const refresh = jwt.generateRefreshToken(sessionPayload());

  const res = await request({
    method: "GET",
    path: "/api/v1/pos/init",
    token: refresh,
  });

  assert.equal(res.status, 401);
});

test("a 2FA challenge token is rejected everywhere with the tenant at token_version 0", async () => {
  /* The gate: with the tenant at token_version 0 a challenge token must
     still not reach a protected route. It is minted before the second factor,
     so \`subject id\`, audience and flag all disagree with the access-token
     contract. */
  const challenge = twoFactor.generateChallengeToken(sessionPayload());

  const res = await request({
    method: "GET",
    path: "/api/v1/pos/init",
    token: challenge,
  });

  assert.equal(res.status, 401, "a challenge token must never be an API credential");
});
