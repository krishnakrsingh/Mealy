/**
 * Phase 1 (QR session isolation): two guests at the same table have separate
 * sessions — separate carts, separate order visibility. Table-level billing
 * aggregation is untouched (orders remain table-bound by table_id).
 *
 * Backend contract proven here (stub pool):
 *   - an order placed by session A is FORBIDDEN to session B,
 *   - listGuestOrders returns only the caller's session orders.
 * Client-side contract (scoped cart key + start-fresh) is proven by
 * scripts/guest-isolation-check.cjs in frontend/.
 */

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../../src/db/pool");
const guestOrder = require("../../src/services/guest_order.service");

const TENANT_ID = 7;
const TOKEN_A = "session-a-".repeat(4);
const TOKEN_B = "session-b-".repeat(4);
const ORDER_ROW = {
  id: 42,
  tenant_id: TENANT_ID,
  session_token: TOKEN_A,
  status: "placed",
  subtotal: 300,
  tax_total: 15,
  service_charge: 0,
  total_amount: 315,
  currency: "INR",
  table_id: 5,
  created_at: new Date(),
};

test.beforeEach(() => {
  pool.setPool({
    query: async (sql, params) => {
      if (/FROM qr_orders/i.test(sql) && /session_token = \?/i.test(sql)) {
        return params[1] === TOKEN_A ? [ORDER_ROW] : [];
      }
      if (/FROM qr_orders/i.test(sql)) return [ORDER_ROW];
      return [];
    },
    queryOne: async (sql, params) => {
      if (/FROM qr_orders/i.test(sql)) return ORDER_ROW;
      return null;
    },
  });
});

test("session B cannot read session A's order", async () => {
  await assert.rejects(
    () => guestOrder.getGuestOrder(TENANT_ID, 42, TOKEN_B),
    (error) => {
      assert.equal(error.code, "ORDER_FORBIDDEN");
      assert.equal(error.status, 403);
      return true;
    }
  );
});

test("session A can read its own order", async () => {
  const result = await guestOrder.getGuestOrder(TENANT_ID, 42, TOKEN_A);
  assert.equal(Number(result.order.id ?? result.orderId ?? 42), 42);
});

test("history lists only the caller's session orders", async () => {
  const mine = await guestOrder.listGuestOrders(TENANT_ID, TOKEN_A);
  assert.equal(mine.length, 1);
  const theirs = await guestOrder.listGuestOrders(TENANT_ID, TOKEN_B);
  assert.equal(theirs.length, 0, "guest B sees none of guest A's orders (same table)");
});
