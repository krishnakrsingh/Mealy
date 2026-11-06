/**
 * Kiosk mode — the session lifecycle and the audit trail of a kiosk order.
 */

const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

const BACKEND_ROOT = path.resolve(__dirname, "..", "..");
require("dotenv").config({ path: path.join(BACKEND_ROOT, ".env") });

const { createDbStub, installStub, uninstallStub } = require("../integration/_db-stub");

const kiosk = require("../../src/services/kiosk.service");

/**
 * A session row as the database would return it.
 * @param {object} [overrides]
 */
function sessionRow(overrides = {}) {
  return {
    id: 7,
    tenant_id: 3,
    outlet_id: 0,
    session_token: "token-abc",
    device_label: "lobby-1",
    table_ref: "T-12",
    cart_payload: null,
    status: "active",
    order_id: null,
    last_seen_at: new Date(),
    expires_at: new Date(Date.now() + 60 * 60 * 1000),
    created_at: new Date(),
    ...overrides,
  };
}

let stub;

beforeEach(() => {
  stub = createDbStub();
  installStub(stub);
});

afterEach(() => {
  uninstallStub();
});

/* -------------------------------------------------------------------------- */
/* The token                                                                    */
/* -------------------------------------------------------------------------- */

test("a kiosk token is opaque and unique", () => {
  const tokens = new Set();
  for (let i = 0; i < 100; i += 1) {
    const token = kiosk.generateKioskToken();
    assert.equal(token.length, 48);
    assert.match(token, /^[0-9a-f]+$/);
    assert.equal(tokens.has(token), false);
    tokens.add(token);
  }
});

/* -------------------------------------------------------------------------- */
/* The expiry                                                                  */
/* -------------------------------------------------------------------------- */

test("a kiosk session expires after its TTL", () => {
  assert.equal(kiosk.KIOSK_SESSION_TTL_MINUTES, 30);
  assert.equal(kiosk.KIOSK_IDLE_TIMEOUT_SECONDS, 90);

  const expiry = kiosk.expiryFromNow(30);
  const deltaMinutes = Math.round((expiry.getTime() - Date.now()) / 60000);
  assert.ok(deltaMinutes >= 29 && deltaMinutes <= 30, `unexpected ttl ${deltaMinutes}`);
});

test("an expired kiosk session is refused", () => {
  const now = new Date();

  assert.equal(kiosk.isSessionExpired(null, now), true);
  assert.equal(
    kiosk.isSessionExpired(
      { status: "active", expires_at: new Date(now.getTime() - 1000) },
      now
    ),
    true
  );
  assert.equal(
    kiosk.isSessionExpired(
      { status: "active", expires_at: new Date(now.getTime() + 60000) },
      now
    ),
    false
  );
  assert.equal(
    kiosk.isSessionExpired(
      { status: "ordered", expires_at: new Date(now.getTime() + 60000) },
      now
    ),
    true
  );
});

test("an expired kiosk session cannot place an order", async () => {
  stub.setRules([
    {
      match: "FROM kiosk_sessions",
      rows: [sessionRow({ expires_at: new Date(Date.now() - 1000) })],
    },
  ]);

  await assert.rejects(
    () => kiosk.createKioskOrderDB(3, "token-abc", { cart: [{ item_id: 1, quantity: 1 }] }),
    (error) => error.code === "KIOSK_SESSION_EXPIRED"
  );

  assert.equal(stub.callsMatching("INSERT INTO audit_logs").length, 0);
});

/* -------------------------------------------------------------------------- */
/* The audit                                                                   */
/* -------------------------------------------------------------------------- */

test("a kiosk order is audited", async () => {
  stub.setRules([
    {
      match: "FROM kiosk_sessions",
      rows: [sessionRow()],
    },
  ]);

  const result = await kiosk.createKioskOrderDB(
    3,
    "token-abc",
    { cart: [{ item_id: 1, quantity: 2 }] },
    { username: "lobby-1" },
    {
      createCheckout: async () => ({
        orderId: 42,
        invoiceId: 21,
        totals: { total_minor: 50000 },
      }),
    }
  );

  assert.equal(result.orderId, 42);
  assert.equal(result.kiosk_session_id, 7);

  const auditCalls = stub.callsMatching("INSERT INTO audit_logs");
  assert.equal(auditCalls.length, 1);

  const [tenantId, username, role, action, entity, entityId, summary] =
    auditCalls[0].params;
  assert.equal(tenantId, 3);
  assert.equal(username, "lobby-1");
  assert.equal(role, "kiosk");
  assert.equal(action, "create");
  assert.equal(entity, "kiosk_order");
  assert.equal(entityId, "42");
  assert.match(summary, /Kiosk order #42/);

  const meta = JSON.parse(auditCalls[0].params[9]);
  assert.equal(meta.source, "kiosk");

  // The session is closed with the order.
  const sessionUpdates = stub.callsMatching("SET status = 'ordered'");
  assert.equal(sessionUpdates.length, 1);
});

test("an empty kiosk cart is refused", async () => {
  stub.setRules([
    {
      match: "FROM kiosk_sessions",
      rows: [sessionRow()],
    },
  ]);

  await assert.rejects(
    () => kiosk.createKioskOrderDB(3, "token-abc", { cart: [] }),
    (error) => error.code === "CART_EMPTY"
  );

  assert.equal(stub.callsMatching("INSERT INTO audit_logs").length, 0);
});

test("a kiosk order without a session is refused", async () => {
  stub.setRules([
    {
      match: "FROM kiosk_sessions",
      rows: [],
    },
  ]);

  await assert.rejects(
    () => kiosk.createKioskOrderDB(3, "unknown", { cart: [{ item_id: 1, quantity: 1 }] }),
    (error) => error.code === "KIOSK_SESSION_INVALID"
  );
});

/* -------------------------------------------------------------------------- */
/* The sweeper                                                                 */
/* -------------------------------------------------------------------------- */

test("the abandoned kiosk sessions are expired", async () => {
  stub.setRules([{ match: "UPDATE kiosk_sessions", rows: { affectedRows: 3 } }]);

  const result = await kiosk.expireKioskSessionsDB();
  assert.equal(result.expired, 3);
});
