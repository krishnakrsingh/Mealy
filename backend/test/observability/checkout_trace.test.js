/**
 * OPS-06 — one request id, three trails.
 *
 * The launch gate (G-15) asks: a failed sale produces a single request id
 * that appears in the logs, the error report and the audit trail. This test
 * forces a checkout to fail with a 500 and then proves the same rid joins
 * all three. It also checks the failure is counted in the request metrics.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const path = require("path");

const path_ = require("path");
require("dotenv").config({ path: path_.join(__dirname, "..", "..", ".env") });

const { createDbStub, installStub, uninstallStub, BACKEND_ROOT } = require(
  path.join(__dirname, "..", "integration", "_db-stub")
);
const logger = require(path.join(BACKEND_ROOT, "src", "utils", "logger"));
const opsService = require(path.join(BACKEND_ROOT, "src", "services", "ops.service"));
const jwt = require(path.join(BACKEND_ROOT, "src", "utils", "jwt.js"));

const TENANT_ID = 42;
const USERNAME = "cashier";

function checkoutRules() {
  return [
    {
      match: /FROM\s+tenants\s+where\s+id\s*=/i,
      rows: [{ id: TENANT_ID, is_active: 1, hasTrial: 0, token_version: 0 }],
    },
    {
      match: /FROM\s+users\s+u/i,
      rows: [
        {
          username: USERNAME,
          role: "admin",
          scope: "POS",
          plan_features: JSON.stringify(["POS"]),
          is_active: 1,
          name: "Test User",
        },
      ],
    },
    {
      match: /FROM\s+payment_methods\s+WHERE tenant_id\s*=\s*\?/i,
      rows: [{ id: 1, legacy_payment_type_id: null, is_active: 1 }],
    },
    /* the failure: the server cannot read the menu, so the sale itself
       never happens and the request must surface as a 500 */
    {
      match: /FROM\s+menu_items\s+WHERE tenant_id\s*=\s*\? AND id IN/i,
      rows: () => {
        throw new Error("connection terminated during query");
      },
    },
  ];
}

/** Boot the app with the stub and make one request. */
async function request(stub, options) {
  const app = require(path.join(BACKEND_ROOT, "src", "app.js"));
  const server = http.createServer(app);

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  try {
    const csrf = "e".repeat(64);
    const headers = {
      ...(options.headers || {}),
      "Content-Type": "application/json",
    };
    if (options.token) {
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
              /* keep the raw text */
            }
            resolve({ status: res.statusCode, body, headers: res.headers });
          });
        }
      );
      req.on("error", reject);
      if (options.body !== undefined) req.write(JSON.stringify(options.body));
      req.end();
    });
  } finally {
    await new Promise((close) => server.close(close));
  }
}

function mintToken() {
  return jwt.generateAccessToken({
    tenant_id: TENANT_ID,
    username: USERNAME,
    name: "Test User",
    role: "admin",
    tokenVersion: 0,
  });
}

let stub;
const bucket = [];

test.before(() => {
  logger.setSink((line) => bucket.push(line));
  stub = createDbStub({ rules: checkoutRules() });
  installStub(stub);
});

test.after(() => {
  logger.resetSink();
  uninstallStub();
});

test.beforeEach(() => {
  stub.reset();
  stub.setRules(checkoutRules());
  bucket.length = 0;
  opsService.resetMetrics();
});

test("a failed checkout produces one rid in the logs, the error report and the audit trail", async () => {
  const res = await request(stub, {
    method: "POST",
    path: "/api/v1/pos/checkout",
    token: mintToken(),
    body: {
      cart: [{ id: 1, quantity: 1 }],
      payments: [{ payment_method_id: 1 }],
      client_request_id: "checkout-trace-1",
    },
  });

  const rid = res.headers["x-request-id"];
  assert.equal(res.status, 500, `expected a 500, got ${res.status}: ${JSON.stringify(res.body)}`);
  assert.ok(rid, "the response carries the request id");

  /* ---- the logs ---------------------------------------------------------- */
  const lines = bucket.map((line) => JSON.parse(line));

  const access = lines.find((entry) => entry.msg === "request" && entry.rid === rid);
  assert.ok(access, `no access-log line with rid=${rid}; got: ${JSON.stringify(lines)}`);
  assert.equal(access.status, 500);
  assert.equal(access.method, "POST");

  const failed = lines.find((entry) => entry.msg === "request failed" && entry.rid === rid);
  assert.ok(failed, `no error-log line with rid=${rid}; got: ${JSON.stringify(lines)}`);

  /* ---- the error report --------------------------------------------------- */
  const clientErrors = stub.callsMatching("INSERT INTO client_errors");
  assert.ok(clientErrors.length >= 1, "the error report must exist");
  const clientReport = clientErrors.at(-1);
  assert.equal(clientReport.params[6], rid, "client_errors.request_id carries the rid");
  assert.equal(clientReport.params[0], TENANT_ID, "the report is tenant-scoped");

  /* ---- the audit trail ----------------------------------------------------- */
  const audits = stub.callsMatching("INSERT INTO audit_logs");
  assert.equal(audits.length, 1, "exactly one audit row for one failed checkout");
  const audit = audits[0];
  assert.equal(audit.params[3], "error", "the audit action is error");
  assert.equal(audit.params[12], rid, "audit_logs.request_id carries the rid");

  /* ---- the metrics --------------------------------------------------------- */
  const metrics = opsService.getRequestMetrics();
  assert.equal(metrics.errorRequests, 1);
  assert.equal(metrics.byStatus["500"], 1);
  const checkoutRoute = metrics.byRoute.find(
    (row) => row.route === "POST /api/v1/pos/checkout"
  );
  if (!checkoutRoute) console.log("ROUTES:", JSON.stringify(metrics.byRoute)); assert.ok(checkoutRoute, "the checkout route is tracked by name");
  assert.equal(checkoutRoute.errors, 1);
});


