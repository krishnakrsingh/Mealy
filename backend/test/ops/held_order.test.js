/**
 * Held orders / POS drafts (feature 1.15) — pure unit tests.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const held = require("../../src/services/held_order.service");

/* -------------------------------------------------------------------------- */
/* Cart helpers                                                               */
/* -------------------------------------------------------------------------- */

test("a cart line is priced in minor units", () => {
  assert.equal(held.lineTotalMinor({ price_minor: 2500, quantity: 3 }), 7500);
  assert.equal(held.lineTotalMinor({ price: 12.5, quantity: 2 }), 2500);
  assert.equal(held.lineTotalMinor({ quantity: 2 }), 0);
  assert.equal(held.lineTotalMinor(null), 0);
});

test("the cart summary counts lines, quantity and subtotal", () => {
  assert.deepEqual(
    held.summariseCart([
      { price_minor: 1000, quantity: 2 },
      { price: 5, quantity: 1 },
    ]),
    { lines: 2, quantity: 3, subtotal_minor: 2500 }
  );
  assert.deepEqual(held.summariseCart(null), { lines: 0, quantity: 0, subtotal_minor: 0 });
});

/* -------------------------------------------------------------------------- */
/* Draft normalisation                                                        */
/* -------------------------------------------------------------------------- */

test("a draft is normalised into the stored shape", () => {
  const draft = held.normaliseDraft(
    {
      client_ref: "terminal-1-42",
      title: "Table 4",
      nameRef: "ignored when title exists",
      cart: [{ price_minor: 1000, quantity: 1 }],
      customerType: "walk_in",
      tableId: 4,
    },
    0
  );

  assert.equal(draft.client_ref, "terminal-1-42");
  assert.equal(draft.title, "Table 4");
  assert.deepEqual(draft.payload.cart, [{ price_minor: 1000, quantity: 1 }]);
  assert.equal(draft.meta.customer_type, "walk_in");
  assert.equal(draft.meta.table_id, 4);
});

test("a draft may carry its cart in `items` (legacy POS shape)", () => {
  const draft = held.normaliseDraft({ items: [{ price: 3, quantity: 1 }] }, 0);
  assert.equal(draft.client_ref, "draft-1");
  assert.deepEqual(draft.payload.cart, [{ price: 3, quantity: 1 }]);
});

test("a draft without a cart is rejected", () => {
  assert.throws(() => held.normaliseDraft({ title: "no cart" }, 1), /has no cart/);
  assert.throws(() => held.normaliseDraft(null, 0), /is not an object/);
});

test("duplicate draft references are rejected", () => {
  assert.throws(
    () =>
      held.normaliseDrafts([
        { client_ref: "same", cart: [] },
        { client_ref: "same", cart: [] },
      ]),
    /Duplicate draft client_ref/
  );
});

test("a terminal cannot hold more than the maximum number of drafts", () => {
  const drafts = Array.from({ length: held.MAX_DRAFTS + 1 }, (_, index) => ({
    client_ref: `d${index}`,
    cart: [],
  }));
  assert.throws(() => held.normaliseDrafts(drafts), /at most/);
  assert.equal(held.normaliseDrafts(drafts.slice(0, held.MAX_DRAFTS)).length, held.MAX_DRAFTS);
});

/* -------------------------------------------------------------------------- */
/* Expiry                                                                     */
/* -------------------------------------------------------------------------- */

test("an expired hold is detected, a live one is not", () => {
  const now = new Date("2026-01-01T12:00:00Z");
  assert.equal(held.isHoldExpired("2026-01-01T11:59:59Z", now), true);
  assert.equal(held.isHoldExpired("2026-01-01T12:00:01Z", now), false);
  assert.equal(held.isHoldExpired(null, now), false);
  assert.equal(held.isHoldExpired("not-a-date", now), false);
});

test("a held order exposes its payload and totals", () => {
  const shape = held.toHeldOrder({
    id: 7,
    client_ref: "c-7",
    kind: "hold",
    title: "Table 2",
    status: "held",
    payload: JSON.stringify({ cart: [{ price_minor: 1500, quantity: 2 }] }),
    meta: JSON.stringify({ table_id: 2 }),
    created_at: "2026-01-01T12:00:00Z",
  });

  assert.equal(shape.id, 7);
  assert.equal(shape.kind, "hold");
  assert.equal(shape.meta.table_id, 2);
  assert.deepEqual(shape.totals, { lines: 1, quantity: 2, subtotal_minor: 3000 });
});
