/**
 * The customer endpoints, exercised over HTTP with the real Express app.
 *
 * The MySQL pool is replaced by the in-memory stub of the integration suite,
 * so the app boots without a database.
 */

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

/* The wallet/display/customer-account/public-receipt surfaces are launch
   add-ons (FEA-10); this suite exercises them over HTTP, so it opts in. */
process.env.LAUNCH_FEATURES = "display,wallet,customer-accounts,public-receipt";

const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const path = require("path");

const { createDbStub, installStub, uninstallStub, BACKEND_ROOT } = require("../integration/_db-stub");

const accounts = require("../../src/services/customer_account.service");
const receipts = require("../../src/services/public_receipt.service");

const TENANT_ID = 42;
const OUTLET_ID = 7;

/**
 * The rows the stub answers with.
 */
function stubRules() {
  return [
    {
      match: /FROM\s+outlets\s+o\s+JOIN\s+tenants/i,
      rows: [{ id: OUTLET_ID, tenant_id: TENANT_ID, name: "Main Street" }],
    },
    {
      match: /FROM\s+orders/i,
      rows: [
        {
          token_no: 41,
          date: "2026-10-22T19:00:00Z",
          status: "in_preparation",
          // The row carries much more than the display may show.
          customer_name: "Alice",
          customer_phone: "9876543210",
          price: 450,
          total: 900,
        },
      ],
    },
    {
      match: /FROM\s+store_details/i,
      rows: [{ store_name: "RestroPro Test Kitchen", logo: "/logo.png", currency: "INR" }],
    },
    {
      match: /FROM\s+display_now_serving/i,
      rows: [{ token_no: 40, state: "called", called_at: "2026-10-22T19:10:00Z" }],
    },
    {
      match: /FROM\s+customer_accounts/i,
      rows: [
        {
          id: 1,
          tenant_id: TENANT_ID,
          email: "alice@example.com",
          phone: "9000000001",
          name: "Alice",
          status: "active",
          email_verified_at: "2026-10-22T10:00:00Z",
        },
      ],
    },
    {
      match: /FROM\s+customer_account_sessions/i,
      rows: [{ id: 5, customer_account_id: 1, tenant_id: TENANT_ID }],
    },
    {
      match: /FROM\s+loyalty_memberships/i,
      rows: [
        {
          id: 31,
          points_balance: 120,
          stamps_balance: 1,
          lifetime_points: 400,
          loyalty_tier_id: 1,
          referral_code: "ABCD1234",
          status: "active",
        },
      ],
    },
    {
      match: /FROM\s+loyalty_tiers/i,
      rows: [{ id: 1, name: "Silver", min_lifetime_points: 0 }],
    },
    {
      match: /FROM\s+gift_cards/i,
      rows: [],
    },
  ];
}

/**
 * Send a request to the booted app.
 */
async function request(options) {
  const app = require(path.join(BACKEND_ROOT, "src", "app.js"));
  const server = http.createServer(app);

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  try {
    const headers = { ...(options.headers || {}) };
    if (options.token) headers.Authorization = `Bearer ${options.token}`;
    if (options.body !== undefined) headers["Content-Type"] = "application/json";

    const payload = options.body === undefined ? undefined : JSON.stringify(options.body);

    return await new Promise((resolve, reject) => {
      const req = http.request(
        { host: "127.0.0.1", port, method: options.method, path: options.path, headers },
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

before(() => {
  stub = createDbStub({ rules: stubRules() });
  installStub(stub);
});

after(() => {
  uninstallStub();
});

beforeEach(() => {
  stub.reset();
  stub.setRules(stubRules());
});

test("the display answers without a session", async () => {
  const res = await request({ method: "GET", path: `/api/v1/display/${OUTLET_ID}` });

  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.orders.in_preparation.length, 1);
  assert.equal(res.body.data.orders.in_preparation[0].token, "41");
  assert.equal(res.body.data.now_serving.length, 1);
});

test("the display payload carries no price and no customer name", async () => {
  const res = await request({ method: "GET", path: `/api/v1/display/${OUTLET_ID}` });
  const serialized = JSON.stringify(res.body);

  for (const forbidden of ["price", "total", "amount", "customer", "phone", "email", "invoice"]) {
    assert.equal(
      serialized.toLowerCase().includes(forbidden),
      false,
      `the display payload must not carry "${forbidden}"`
    );
  }

  assert.equal(serialized.includes("Alice"), false);
  assert.equal(serialized.includes("9876543210"), false);
  assert.equal(serialized.includes("450"), false);
});

test("the now serving board answers without a session", async () => {
  const res = await request({ method: "GET", path: `/api/v1/display/${OUTLET_ID}/now-serving` });

  assert.equal(res.status, 200);
  assert.equal(res.body.data.now_serving.length, 1);
  assert.equal(res.body.data.now_serving[0].token, "40");
});

test("the Apple pass is refused when the server has no Apple material", async () => {
  const token = accounts.signAccessToken({ id: 1, tenant_id: TENANT_ID }, 5);

  const res = await request({
    method: "POST",
    path: "/api/v1/wallet/apple/pass",
    token,
    body: {},
  });

  assert.equal(res.status, 501);
  assert.equal(res.body.success, false);
  assert.equal(res.body.code, "PASSKIT_NOT_CONFIGURED");
  assert.ok(Array.isArray(res.body.meta.missing));
  assert.ok(res.body.meta.missing.length > 0);
  // A pass must never be returned when the material is missing.
  assert.equal(res.body.data, undefined);
});

test("the wallet status reports that Apple is not configured", async () => {
  const token = accounts.signAccessToken({ id: 1, tenant_id: TENANT_ID }, 5);

  const res = await request({ method: "GET", path: "/api/v1/wallet/status", token });

  assert.equal(res.status, 200);
  assert.equal(res.body.data.apple.configured, false);
  assert.equal(res.body.data.google.configured, false);
});

test("the portal refuses a request without a customer session", async () => {
  const res = await request({ method: "GET", path: "/api/v1/customer-accounts/portal/orders" });

  assert.equal(res.status, 401);
  assert.equal(res.body.success, false);
});

test("a staff token is refused by the customer portal", async () => {
  const { generateAccessToken } = require(path.join(BACKEND_ROOT, "src", "utils", "jwt.js"));
  const staffToken = generateAccessToken({
    tenant_id: TENANT_ID,
    username: "cashier",
    role: "user",
    scope: "POS",
    tokenVersion: 0,
  });

  const res = await request({
    method: "GET",
    path: "/api/v1/customer-accounts/portal/orders",
    token: staffToken,
  });

  assert.equal(res.status, 401);
  assert.equal(res.body.success, false);
});

test("a tampered receipt link is refused", async () => {
  const token = receipts.signReceiptToken(receipts.buildTokenPayload(TENANT_ID, 101, 1));
  const raw = Buffer.from(token, "base64url").toString("utf8");
  const parts = raw.split(".");
  const flipped = parts[1][0] === "a" ? `b${parts[1].slice(1)}` : `a${parts[1].slice(1)}`;
  const tampered = Buffer.from(`${parts[0]}.${flipped}.${parts[2]}`, "utf8").toString("base64url");

  const res = await request({ method: "GET", path: `/api/v1/public-receipt/${tampered}` });

  assert.equal(res.status, 404);
  assert.equal(res.body.success, false);
  assert.equal(res.body.code, "RECEIPT_INVALID");
});

test("a garbage receipt link is refused", async () => {
  const res = await request({
    method: "GET",
    path: `/api/v1/public-receipt/${"x".repeat(48)}`,
  });

  assert.equal(res.status, 404);
  assert.equal(res.body.success, false);
  assert.equal(res.body.code, "RECEIPT_INVALID");
});
