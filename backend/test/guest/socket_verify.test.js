/**
 * Phase 4: socket room access for guests is per-order and session-bound.
 * verifyGuestOrderAccess is the gate index.js join_guest_order uses.
 */

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../../src/db/pool");
const guestOrder = require("../../src/services/guest_order.service");

const TOKEN = "session-verify-".repeat(3);

test.beforeEach(() => {
  pool.setPool({
    query: async (sql, params) => {
      if (/FROM qr_orders/i.test(sql)) {
        return [{ id: Number(params[0]), tenant_id: 7, session_token: TOKEN }];
      }
      return [];
    },
    queryOne: async (sql, params) => {
      if (/FROM qr_orders/i.test(sql)) {
        return { id: Number(params[0]), tenant_id: 7, session_token: TOKEN };
      }
      return null;
    },
  });
});

test("the owning session can join the order room", async () => {
  const access = await guestOrder.verifyGuestOrderAccess(42, TOKEN);
  assert.equal(access && access.tenantId, 7);
});

test("a stranger's token cannot join the order room", async () => {
  assert.equal(await guestOrder.verifyGuestOrderAccess(42, "other-token"), null);
  assert.equal(await guestOrder.verifyGuestOrderAccess(42, null), null);
  assert.equal(await guestOrder.verifyGuestOrderAccess(null, TOKEN), null);
});
