/**
 * Integration test: the Express application booted for real, without a
 * database.
 *
 * The app is the production `src/app.js`; only the MySQL connection is
 * replaced by the in-memory stub (see `_db-stub.js`).
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");

const { createDbStub, installStub, uninstallStub, BACKEND_ROOT } = require("./_db-stub");

const path = require("path");

const TENANT_ID = 42;
const USERNAME = "cashier";

/** A tenant that is alive and whose token version matches the token. */
function tenantRules(overrides = {}) {
  return [
    {
      match: /FROM\s+tenants\s+where\s+id\s*=/i,
      rows: [
        {
          id: TENANT_ID,
          is_active: 1,
          hasTrial: 0,
          token_version: 0,
          ...overrides.tenant,
        },
      ],
    },
    {
      match: /FROM\s+users\s+u/i,
      rows: [
        {
          username: USERNAME,
          role: overrides.role || "user",
          scope: overrides.scope ?? "POS",
          plan_features: overrides.planFeatures ?? JSON.stringify(["POS", "ORDERS"]),
          is_active: 1,
          name: "Test User",
        },
      ],
    },
  ];
}

/**
 * Boot the app with a stub and run a request against it.
 *
 * A real browser fetches /api/v1/auth/csrf once and then sends the matching
 * pair. To keep the CSRF barrier honest the helper does the same: a
 * cookie-authenticated call carries the pair too. Pass `csrf: false` to
 * deliberately exercise the unauthenticated-at-the-barrier path.
 *
 * @param {object} stub
 * @param {{method:string, path:string, headers?:object, body?:any, token?:string, csrf?:string|false}} options
 * @returns {Promise<{status:number, body:any, headers:object}>}
 */
async function request(stub, options) {
  require(path.join(BACKEND_ROOT, "src", "services", "permission.service")).clearPermissionCache();
  const app = require(path.join(BACKEND_ROOT, "src", "app.js"));
  const server = http.createServer(app);

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  try {
    const headers = { ...(options.headers || {}) };
    if (options.token) {
      /* the browser's double-submit pair, generated fresh per request */
      const csrf = options.csrf === undefined ? "f".repeat(64) : options.csrf;
      headers.Cookie = `accessToken=${options.token}${csrf ? `; restroprosaas__csrf=${csrf}` : ""}`;
      if (csrf) headers["X-CSRF-Token"] = csrf;
    }
    if (options.body !== undefined) headers["Content-Type"] = "application/json";

    const payload =
      options.body === undefined ? undefined : JSON.stringify(options.body);

    return await new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: "127.0.0.1",
          port,
          method: options.method,
          path: options.path,
          headers,
        },
        (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            let body = text;
            try {
              body = text ? JSON.parse(text) : null;
            } catch (e) {
              /* keep the raw text */
            }
            resolve({ status: res.statusCode, body, headers: res.headers });
          });
        }
      );
      req.on("error", reject);
      if (payload !== undefined) req.write(payload);
      req.end();
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

let stub;

test.before(() => {
  stub = createDbStub({ rules: tenantRules() });
  installStub(stub);
});

test.after(() => {
  uninstallStub();
});

test.beforeEach(() => {
  stub.reset();
  stub.setRules(tenantRules());
});

test("GET /health answers 200", async () => {
  const res = await request(stub, { method: "GET", path: "/health" });
  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.service, "restropro-api");
});

test("GET /ready is 200 when the database and migrations are green", async () => {
  const { listMigrationFilesSync } = require(
    path.join(BACKEND_ROOT, "src", "db", "migrate.js")
  );
  const files = listMigrationFilesSync();
  stub.setRules([
    { match: /FROM schema_migrations/, rows: files.map((filename) => ({ filename })) },
  ]);

  const res = await request(stub, { method: "GET", path: "/ready" });

  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.checks.database.ok, true);
  assert.equal(res.body.checks.migrations.ok, true);
  assert.equal(res.body.checks.migrations.pendingCount, 0);
});

test("GET /ready is 503 with a pending migration and does not report ready", async () => {
  stub.setRules([{ match: /FROM schema_migrations/, rows: [] }]);

  const res = await request(stub, { method: "GET", path: "/ready" });

  assert.equal(res.status, 503);
  assert.equal(res.body.success, false);
  assert.equal(res.body.code, "NOT_READY");
  assert.equal(res.body.checks.migrations.ok, false);
  assert.equal(res.body.checks.migrations.pendingCount > 0, true);
});

test("GET /ready is 503 when the database is unreachable", async () => {
  stub.setRules([
    {
      match: /FROM schema_migrations/,
      rows: [{ filename: "anything" }],
    },
    {
      match: /SELECT 1/i,
      rows: () => {
        throw new Error("connection refused");
      },
    },
  ]);

  const res = await request(stub, { method: "GET", path: "/ready" });

  assert.equal(res.status, 503);
  assert.equal(res.body.success, false);
  assert.equal(res.body.checks.database.ok, false);
});

test("the root route describes the service", async () => {
  const res = await request(stub, { method: "GET", path: "/" });
  assert.equal(res.status, 200);
  assert.equal(res.body.health, "/health");
});

test("an unknown API route answers 404 with the standard envelope", async () => {
  const res = await request(stub, { method: "GET", path: "/api/v1/this-area-does-not-exist" });
  assert.equal(res.status, 404);
  assert.equal(res.body.success, false);
  assert.equal(res.body.code, "NOT_FOUND");
  assert.match(res.body.message, /not found/i);
});

test("a protected route without a token answers 401", async () => {
  const res = await request(stub, { method: "GET", path: "/api/v1/pos/init" });
  assert.equal(res.status, 401);
  assert.equal(res.body.success, false);
});

test("a protected route with a garbage token answers 401", async () => {
  const res = await request(stub, {
    method: "GET",
    path: "/api/v1/pos/init",
    token: "not-a-jwt",
  });
  assert.equal(res.status, 401);
});

test("a scoped route answers 403 when the staff scope is missing", async () => {
  stub.setRules(tenantRules({ scope: "KITCHEN" }));

  const { generateAccessToken } = require(path.join(BACKEND_ROOT, "src", "utils", "jwt.js"));
  const token = generateAccessToken({
    tenant_id: TENANT_ID,
    username: USERNAME,
    name: "Test User",
    role: "user",
    scope: "KITCHEN",
    tokenVersion: 0,
  });

  const res = await request(stub, { method: "GET", path: "/api/v1/pos/init", token });
  assert.equal(res.status, 403);
  assert.equal(res.body.code, "INSUFFICIENT_SCOPE");
});

test("a scoped route answers 403 when the plan does not include the feature", async () => {
  stub.setRules(tenantRules({ planFeatures: JSON.stringify(["KITCHEN"]) }));

  const { generateAccessToken } = require(path.join(BACKEND_ROOT, "src", "utils", "jwt.js"));
  const token = generateAccessToken({
    tenant_id: TENANT_ID,
    username: USERNAME,
    name: "Test User",
    role: "user",
    scope: "POS",
    tokenVersion: 0,
  });

  const res = await request(stub, { method: "GET", path: "/api/v1/pos/init", token });
  assert.equal(res.status, 403);
  assert.equal(res.body.code, "FEATURE_NOT_IN_PLAN");
});

test("a token minted before a password change is rejected", async () => {
  stub.setRules(tenantRules({ tenant: { token_version: 3 } }));

  const { generateAccessToken } = require(path.join(BACKEND_ROOT, "src", "utils", "jwt.js"));
  const token = generateAccessToken({
    tenant_id: TENANT_ID,
    username: USERNAME,
    name: "Test User",
    role: "user",
    scope: "POS",
    tokenVersion: 0,
  });

  const res = await request(stub, { method: "GET", path: "/api/v1/pos/init", token });
  assert.equal(res.status, 401);
  assert.equal(res.body.code, "TOKEN_VERSION_MISMATCH");
});

test("a deleted tenant is rejected", async () => {
  stub.setRules([
    { match: /FROM\s+tenants\s+where\s+id\s*=/i, rows: [] },
    ...tenantRules().slice(1),
  ]);

  const { generateAccessToken } = require(path.join(BACKEND_ROOT, "src", "utils", "jwt.js"));
  const token = generateAccessToken({
    tenant_id: TENANT_ID,
    username: USERNAME,
    name: "Test User",
    role: "user",
    scope: "POS",
    tokenVersion: 0,
  });

  const res = await request(stub, { method: "GET", path: "/api/v1/pos/init", token });
  assert.equal(res.status, 401);
  assert.equal(res.body.code, "TENANT_NOT_FOUND");
});

test("a validation failure answers 422 with the field errors", async () => {
  // `POST /api/v1/users/add` validates the body before the controller runs.
  stub.setRules(
    tenantRules({
      role: "admin",
      scope: "SETTINGS",
      planFeatures: JSON.stringify(["SETTINGS", "POS"]),
    })
  );

  const { generateAccessToken } = require(path.join(BACKEND_ROOT, "src", "utils", "jwt.js"));
  const token = generateAccessToken({
    tenant_id: TENANT_ID,
    username: USERNAME,
    name: "Test User",
    role: "admin",
    scope: "SETTINGS",
    tokenVersion: 0,
  });

  const res = await request(stub, {
    method: "POST",
    path: "/api/v1/users/add",
    token,
    body: { username: "x" },
  });

  assert.equal(res.status, 422);
  assert.equal(res.body.success, false);
  assert.equal(res.body.code, "VALIDATION_ERROR");
  assert.ok(Array.isArray(res.body.errors));
  assert.ok(res.body.errors.length > 0);
  assert.ok(res.body.errors.every((e) => e.field && e.message));
});

test("the staff management route is refused without the SETTINGS scope", async () => {
  stub.setRules(
    tenantRules({
      scope: "POS",
      planFeatures: JSON.stringify(["SETTINGS", "POS"]),
    })
  );

  const { generateAccessToken } = require(path.join(BACKEND_ROOT, "src", "utils", "jwt.js"));
  const token = generateAccessToken({
    tenant_id: TENANT_ID,
    username: USERNAME,
    name: "Test User",
    role: "user",
    scope: "POS",
    tokenVersion: 0,
  });

  const res = await request(stub, {
    method: "POST",
    path: "/api/v1/users/add",
    token,
    body: { username: "newbie", password: "longenough1", name: "New", userScopes: ["POS"] },
  });

  assert.equal(res.status, 403);
  assert.equal(res.body.code, "INSUFFICIENT_SCOPE");
});

test("an order id list is bound, never interpolated, into SQL", async () => {
  // The historical SQL injection: `orderIds.join(",")` was spliced into the
  // statement. The request body carries an injection payload; it must end up
  // in the bound parameters and never in the SQL text.
  stub.setRules(tenantRules({ scope: "POS" }));

  const { generateAccessToken } = require(path.join(BACKEND_ROOT, "src", "utils", "jwt.js"));
  const token = generateAccessToken({
    tenant_id: TENANT_ID,
    username: USERNAME,
    name: "Test User",
    role: "user",
    scope: "POS",
    tokenVersion: 0,
  });

  const payload = "1 OR 1=1; DROP TABLE orders;--";
  const res = await request(stub, {
    method: "POST",
    path: "/api/v1/orders/cancel",
    token,
    body: { orderIds: [payload] },
  });

  assert.ok(res.status === 200 || res.status === 400, `unexpected status ${res.status}`);

  // The payload must never reach the SQL text.
  for (const statement of stub.calls) {
    assert.ok(
      !statement.sql.includes("DROP TABLE"),
      `the injection payload leaked into the SQL: ${statement.sql}`
    );
    assert.ok(
      !/IN \(\s*1 OR/i.test(statement.sql),
      `the injection payload leaked into the SQL: ${statement.sql}`
    );
  }

  // The payload is not a positive integer, so it is dropped and no order is
  // touched — the statement (if any) must still be parameterised.
  for (const statement of stub.calls.filter((c) => /UPDATE\s+orders/i.test(c.sql))) {
    assert.match(statement.sql, /id IN \(\?\)/);
  }
});

test("an order id list is bound as a placeholder", async () => {
  stub.setRules(tenantRules({ scope: "POS" }));

  const { generateAccessToken } = require(path.join(BACKEND_ROOT, "src", "utils", "jwt.js"));
  const token = generateAccessToken({
    tenant_id: TENANT_ID,
    username: USERNAME,
    name: "Test User",
    role: "user",
    scope: "POS",
    tokenVersion: 0,
  });

  await request(stub, {
    method: "POST",
    path: "/api/v1/orders/cancel",
    token,
    body: { orderIds: [7, 9] },
  });

  const statement = stub.calls.find((c) => /UPDATE\s+orders/i.test(c.sql));
  assert.ok(statement, "expected an UPDATE orders statement");
  assert.match(statement.sql, /id IN \(\?,\?\)/);
  assert.deepEqual(statement.params.slice(0, 2), [7, 9]);
  assert.equal(statement.params[statement.params.length - 1], TENANT_ID);
});

test("the error handler maps an AppError to its status code", async () => {
  const express = require("express");
  const { errorHandler, AppError } = require(path.join(BACKEND_ROOT, "src", "utils", "errors.js"));

  const mini = express();
  mini.get("/boom", () => {
    throw AppError.conflict("ALREADY_EXISTS", "Already exists");
  });
  mini.get("/teapot", () => {
    throw new Error("unexpected");
  });
  mini.use(errorHandler({ error() {} }));

  const server = http.createServer(mini);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  try {
    const call = (path) =>
      new Promise((resolve, reject) => {
        http
          .get({ host: "127.0.0.1", port, path }, (res) => {
            const chunks = [];
            res.on("data", (c) => chunks.push(c));
            res.on("end", () => {
              resolve({
                status: res.statusCode,
                body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
              });
            });
          })
          .on("error", reject);
      });

    const conflict = await call("/boom");
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.success, false);
    assert.equal(conflict.body.code, "ALREADY_EXISTS");

    const unexpected = await call("/teapot");
    assert.equal(unexpected.status, 500);
    assert.equal(unexpected.body.success, false);
    assert.equal(unexpected.body.code, "INTERNAL_ERROR");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("the real app mounts the error handler last", () => {
  const app = require(path.join(BACKEND_ROOT, "src", "app.js"));
  const stack = app._router.stack;
  const last = stack[stack.length - 1];
  assert.equal(
    last && last.name,
    "handleError",
    "the error handler must be the last middleware registered on the app"
  );
});
