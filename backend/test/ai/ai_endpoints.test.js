/**
 * The AI endpoints, booted for real.
 *
 * The most important guarantee of the whole workstream: WITHOUT a configured
 * provider key every AI endpoint answers with a clear "not configured" error.
 * It never invents an answer.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const path = require("path");

/* `app.js` snapshots nothing, but the router registry is read at boot: the AI
   surface is an opt-in launch add-on (FEA-10), so this suite opts in. */
process.env.LAUNCH_FEATURES = process.env.LAUNCH_FEATURES
  ? `${process.env.LAUNCH_FEATURES},ai`
  : "ai";

const { createDbStub, installStub, uninstallStub, BACKEND_ROOT } = require("../integration/_db-stub");
const { PERMISSIONS } = require(path.join(BACKEND_ROOT, "src", "config", "permissions.config"));

const TENANT_ID = 77;
const USERNAME = "chef";

/**
 * Canonical permissions granted to the fixture user's role.
 *
 * `authorize()` resolves effective permissions from the database (no admin
 * bypass), so the role-permission loader must return real permission codes.
 * The stub's fallback is the root wildcard `"*"`, which `permission.service`
 * deliberately treats as granting nothing — that would make every AI route
 * answer 403 INSUFFICIENT_SCOPE instead of reaching the controller.
 */
const ROLE_PERMISSIONS = [
  PERMISSIONS.REPORTS_VIEW,
  PERMISSIONS.REPORTS_FINANCE,
  PERMISSIONS.SETTINGS_VIEW,
  PERMISSIONS.SETTINGS_STORE,
  PERMISSIONS.SETTINGS_GENERAL,
  PERMISSIONS.INVENTORY_VIEW,
  PERMISSIONS.INVENTORY_RECIPES_MANAGE,
];

/** The stub rules of a healthy, AI-enabled tenant. */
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
          ai_enabled: 1,
          ...overrides.tenant,
        },
      ],
    },
    {
      match: /FROM\s+users\s+u/i,
      rows: [
        {
          username: USERNAME,
          role: overrides.role || "admin",
          scope: overrides.scope ?? "REPORTS,SETTINGS,INVENTORY",
          plan_features: overrides.planFeatures ?? JSON.stringify(["REPORTS", "SETTINGS", "INVENTORY"]),
          is_active: 1,
          name: "Test User",
        },
      ],
    },
    {
      // Mirrors permission.service.loadRolePermissions:
      //   users u JOIN user_roles ur JOIN roles r JOIN role_permissions rp
      //   JOIN permissions p  -> SELECT DISTINCT p.code
      match: /JOIN\s+role_permissions/i,
      rows: ROLE_PERMISSIONS.map((code) => ({ code })),
    },
    {
      // Mirrors permission.service.loadUserPermissions: no direct grants
      // for this fixture, so the effective set comes from the role above.
      match: /JOIN\s+user_permissions/i,
      rows: [],
    },
  ];
}

/**
 * Run a request against the booted app.
 * @param {object} stub
 * @param {object} options
 */
async function request(stub, options) {
  const app = require(path.join(BACKEND_ROOT, "src", "app.js"));
  const server = http.createServer(app);

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  try {
    const headers = { ...(options.headers || {}) };
    if (options.token) {
      const csrf = "e".repeat(64);
      headers.Cookie = `accessToken=${options.token}; mealy__csrf=${csrf}`;
      headers["X-CSRF-Token"] = csrf;
    }
    if (options.body !== undefined) headers["Content-Type"] = "application/json";

    const payload = options.body === undefined ? undefined : JSON.stringify(options.body);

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
          res.on("data", (chunk) => chunks.push(chunk));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            let body = text;
            try {
              body = text ? JSON.parse(text) : null;
            } catch (error) {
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
let token;

/** A token of an admin with every AI scope. */
function authToken() {
  const { generateAccessToken } = require(path.join(BACKEND_ROOT, "src", "utils", "jwt.js"));
  return generateAccessToken({
    tenant_id: TENANT_ID,
    username: USERNAME,
    name: "Test User",
    role: "admin",
    scope: "REPORTS,SETTINGS,INVENTORY",
    tokenVersion: 0,
  });
}

test.before(() => {
  delete process.env.AI_PROVIDER_API_KEY;
  for (const key of ["REPORTING", "ANALYSIS", "FORECAST", "OCR", "VISION"]) {
    delete process.env[`AI_PROFILE_${key}_API_KEY`];
  }
  stub = createDbStub({ rules: tenantRules() });
  installStub(stub);
  token = authToken();
});

test.after(() => {
  uninstallStub();
});

test.beforeEach(() => {
  stub.reset();
  stub.setRules(tenantRules());
});

test("GET /api/v1/ai/status reports that the AI is not configured", async () => {
  const res = await request(stub, { method: "GET", path: "/api/v1/ai/status", token });

  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.configured, false);
  assert.equal(res.body.data.reason, "AI_NOT_CONFIGURED");
  assert.ok(res.body.data.quota);
  assert.ok(res.body.data.quota.limits);
});

test("GET /api/v1/ai/health says 'not configured' instead of pretending", async () => {
  const res = await request(stub, { method: "GET", path: "/api/v1/ai/health", token });

  assert.equal(res.status, 200);
  assert.equal(res.body.data.ok, false);
  assert.equal(res.body.data.status, "not_configured");
});

test("GET /api/v1/ai/tools lists the read-only tools", async () => {
  const res = await request(stub, { method: "GET", path: "/api/v1/ai/tools", token });

  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.body.data));
  assert.ok(res.body.data.length >= 40);
  assert.ok(res.body.data.every((tool) => tool.name && tool.description && tool.parameters));
});

test("POST /api/v1/ai/assistant/chat refuses without a configured key", async () => {
  const res = await request(stub, {
    method: "POST",
    path: "/api/v1/ai/assistant/chat",
    token,
    body: { question: "What was the revenue today?" },
  });

  assert.equal(res.status, 503);
  assert.equal(res.body.success, false);
  assert.equal(res.body.code, "AI_NOT_CONFIGURED");
  assert.match(res.body.message, /not configured/i);
});

test("POST /api/v1/ai/report refuses without a configured key", async () => {
  const res = await request(stub, {
    method: "POST",
    path: "/api/v1/ai/report",
    token,
    body: { question: "What was the revenue today?" },
  });

  assert.equal(res.status, 503);
  assert.equal(res.body.code, "AI_NOT_CONFIGURED");
});

test("POST /api/v1/ai/import/menu-photo refuses without a configured key", async () => {
  const res = await request(stub, {
    method: "POST",
    path: "/api/v1/ai/import/menu-photo",
    token,
    body: { image_base64: "AAAA", mime_type: "image/png" },
  });

  assert.equal(res.status, 503);
  assert.equal(res.body.code, "AI_NOT_CONFIGURED");
});

test("POST /api/v1/ai/import/recipe-photo refuses without a configured key", async () => {
  const res = await request(stub, {
    method: "POST",
    path: "/api/v1/ai/import/recipe-photo",
    token,
    body: { image_base64: "AAAA", mime_type: "image/png" },
  });

  assert.equal(res.status, 503);
  assert.equal(res.body.code, "AI_NOT_CONFIGURED");
});

test("the AI routes need a session", async () => {
  const res = await request(stub, { method: "GET", path: "/api/v1/ai/status" });
  assert.equal(res.status, 401);
});

test("a request without a question is a validation error", async () => {
  const res = await request(stub, {
    method: "POST",
    path: "/api/v1/ai/assistant/chat",
    token,
    body: {},
  });

  assert.equal(res.status, 422);
  assert.equal(res.body.code, "VALIDATION_ERROR");
});

test("the usage endpoint answers with the quota and the metered calls", async () => {
  const res = await request(stub, { method: "GET", path: "/api/v1/ai/usage", token });

  assert.equal(res.status, 200);
  assert.ok(res.body.data.quota);
  assert.ok(Array.isArray(res.body.data.calls));
});
