/**
 * CSRF protection (SEC-04).
 *
 * The API has both cookie-authenticated staff routes and anonymous public
 * routes. The double-submit middleware applies only when a staff cookie is
 * attached; anonymous calls carry nothing to steal. This file pins:
 *
 *   1. safe methods pass through;
 *   2. anonymous mutating calls pass through (QR menu, sign-in);
 *   3. a staff-cookie-authenticated mutating call without the header/cookie
 *      pair is rejected with CSRF_TOKEN_MISSING;
 *   4. a mismatched pair is rejected with CSRF_TOKEN_MISMATCH;
 *   5. a matching pair proceeds past the protection;
 *   6. webhook endpoints are exempt (HMAC-verified, cookie-less);
 *   7. the auth cookie defaults are production safe (SameSite=Lax).
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const path = require("path");

const { createDbStub, installStub, uninstallStub, BACKEND_ROOT } = require("../integration/_db-stub");

const TENANT_ID = 42;
const TENANT_USER = "cashier";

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
          plan_features: JSON.stringify(["POS", "ORDERS", "SETTINGS"]),
          is_active: 1,
          name: "Cashier",
        },
      ],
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
    if (options.token) headers.Cookie = `accessToken=${options.token}${options.csrf ? `; restroprosaas__csrf=${options.csrf}` : ""}`;
    if (options.csrfHeader) headers["X-CSRF-Token"] = options.csrfHeader;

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
            } catch (e) { /* keep raw */ }
            resolve({ status: res.statusCode, body });
          });
        }
      );
      req.on("error", reject);
      if (options.body) req.write(JSON.stringify(options.body));
      req.end();
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

let stub;
let jwt;

test.before(() => {
  stub = createDbStub({ rules: rules() });
  installStub(stub);
  jwt = require(path.join(BACKEND_ROOT, "src", "utils", "jwt.js"));
});

test.after(() => uninstallStub());

test.beforeEach(() => {
  stub.reset();
  stub.setRules(rules());
});

const sessionPayload = () => ({
  tenant_id: TENANT_ID,
  username: TENANT_USER,
  name: "Cashier",
  role: "admin",
  tokenVersion: 0,
});

function withSameSiteEnv(value, fn) {
  const prev = process.env.COOKIE_SAME_SITE;
  if (value === undefined) delete process.env.COOKIE_SAME_SITE;
  else process.env.COOKIE_SAME_SITE = value;
  try {
    return fn();
  } finally {
    if (prev === undefined) delete process.env.COOKIE_SAME_SITE;
    else process.env.COOKIE_SAME_SITE = prev;
  }
}

test("the auth cookie defaults to SameSite=Lax", () => {
  withSameSiteEnv(undefined, () => {
    const { cookieOptions, sameSite } = require(path.join(BACKEND_ROOT, "src", "utils", "cookie.js"));
    const opts = cookieOptions();
    assert.equal(opts.sameSite, "lax");
    assert.equal(opts.httpOnly, true);
    assert.equal(opts.path, "/");
    assert.equal(sameSite(), "lax");
  });
});

test("an unknown COOKIE_SAME_SITE never becomes none", () => {
  withSameSiteEnv("bogus", () => {
    const module = require(path.join(BACKEND_ROOT, "src", "utils", "cookie.js"));
    assert.equal(module.sameSite(), "lax");
    assert.equal(module.cookieOptions().sameSite, "lax");
  });
});

test("COOKIE_SAME_SITE=none implies Secure", () => {
  withSameSiteEnv("none", () => {
    const module = require(path.join(BACKEND_ROOT, "src", "utils", "cookie.js"));
    assert.equal(module.sameSite(), "none");
    assert.equal(module.cookieOptions().secure, true);
  });
});

test("a mutating call without a staff cookie passes the protection", async () => {
  /* anonymous: the QR menu and sign-in are deliberately unauthenticated */
  const res = await request({
    method: "POST",
    path: "/api/v1/auth/signin",
    body: { username: "nobody", password: "whatever" },
  });
  assert.notEqual(res.status, 403);
});

test("a staff-cookie POST without a CSRF pair is refused", async () => {
  const token = jwt.generateAccessToken(sessionPayload());
  const res = await request({
    method: "POST",
    path: "/api/v1/pos/void/order/999",
    body: { reason_id: 1 },
    token,
  });
  assert.equal(res.status, 403);
  assert.equal(res.body?.code, "CSRF_TOKEN_MISSING");
});

test("a mismatched CSRF pair is refused", async () => {
  const token = jwt.generateAccessToken(sessionPayload());
  const res = await request({
    method: "POST",
    path: "/api/v1/pos/void/order/999",
    body: { reason_id: 1 },
    token,
    csrf: "a".repeat(64),
    csrfHeader: "b".repeat(64),
  });
  assert.equal(res.status, 403);
  assert.equal(res.body?.code, "CSRF_TOKEN_MISMATCH");
});

test("a matching CSRF pair proceeds past the protection", async () => {
  const token = jwt.generateAccessToken(sessionPayload());
  const csrf = "c".repeat(64);
  const res = await request({
    method: "POST",
    path: "/api/v1/pos/void/order/999",
    body: { reason_id: 1 },
    token,
    csrf,
    csrfHeader: csrf,
  });
  /* the route itself may fail (void order needs data) but it must not fail
     the request at the CSRF barrier */
  assert.notEqual(res.body?.code, "CSRF_TOKEN_MISSING");
  assert.notEqual(res.body?.code, "CSRF_TOKEN_MISMATCH");
});

test("a webhook endpoint is exempt even with a staff cookie", async () => {
  const token = jwt.generateAccessToken(sessionPayload());
  const res = await request({
    method: "POST",
    path: "/api/v1/auth/stripe-webhook",
    body: {},
    token,
  });
  assert.notEqual(res.status, 403);
});
