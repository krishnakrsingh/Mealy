/**
 * Guest session helpers (cart persistence, token handling).
 */

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const guestSession = require("../../src/services/guest_session.service");

test("the stored cart never keeps a client supplied price", () => {
  const cart = guestSession.sanitizeCartPayload([
    {
      id: 5,
      title: "Burger",
      price: 1,
      total: 1,
      unit_price: 1,
      quantity: 2,
      variant_id: 9,
      addons_ids: [3, 4],
      notes: "no onion",
    },
  ]);

  assert.equal(cart.length, 1);
  assert.equal(cart[0].item_id, 5);
  assert.equal(cart[0].quantity, 2);
  assert.equal(cart[0].variant_id, 9);
  assert.deepEqual(cart[0].addon_ids, [3, 4]);
  assert.equal("price" in cart[0], false);
  assert.equal("total" in cart[0], false);
  assert.equal("unit_price" in cart[0], false);
});

test("the stored cart is bounded", () => {
  const many = Array.from({ length: 200 }, (_, i) => ({ id: i + 1, quantity: 1 }));
  const cart = guestSession.sanitizeCartPayload(many);
  assert.equal(cart.length, 60);

  const cart2 = guestSession.sanitizeCartPayload([{ id: 1, quantity: 9999 }]);
  assert.equal(cart2[0].quantity, 50);

  const cart3 = guestSession.sanitizeCartPayload([{ id: 1, quantity: 0 }]);
  assert.equal(cart3[0].quantity, 1);
});

test("a malformed cart payload never breaks the session", () => {
  const session = guestSession.mapSession({
    id: 1,
    tenant_id: 2,
    table_id: 3,
    session_token: "abc",
    status: "active",
    cart_payload: "{not json",
  });

  assert.deepEqual(session.cart, []);
  assert.equal(session.session_token, "abc");
});

test("session tokens are unguessable and unique", () => {
  const tokens = new Set();
  for (let i = 0; i < 200; i += 1) {
    const token = guestSession.generateSessionToken();
    assert.equal(token.length, 48);
    assert.match(token, /^[0-9a-f]+$/);
    assert.equal(tokens.has(token), false);
    tokens.add(token);
  }
});

test("a session expires after one hour", () => {
  assert.equal(guestSession.SESSION_TTL_MINUTES, 60);
  assert.equal(guestSession.EXPIRY_JOB_NAME, "guest.session.expire");
});
