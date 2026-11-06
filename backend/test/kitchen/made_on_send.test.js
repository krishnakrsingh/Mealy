const test = require("node:test");
const assert = require("node:assert/strict");

const kotService = require("../../src/services/kot.service");

const { deriveSendState, isInPreparingQueue } = kotService;

test("made-on-send: items routed to a made-on-send station are ready the moment the KOT is fired", () => {
  const state = deriveSendState({ made_on_send: 1, holds_items: 0 });

  assert.equal(state.kotStatus, "ready", "batch is created ready");
  assert.equal(state.itemStatus, "ready", "batch items are created ready");
  assert.equal(state.readyAtEqualsSentAt, true, "sent_at == ready_at");
  assert.equal(state.orderItemStatus, "completed", "order items complete immediately");
});

test("made-on-send: made-on-send tickets never appear in the preparing queue", () => {
  const state = deriveSendState({ made_on_send: 1, holds_items: 0 });
  assert.equal(state.inPreparingQueue, false);
  assert.equal(isInPreparingQueue("ready", { made_on_send: 1 }), false);
  assert.equal(isInPreparingQueue("pending", { made_on_send: 1 }), false);
});

test("made-on-send: a normal station keeps the plain pending -> preparing flow", () => {
  const state = deriveSendState({ made_on_send: 0, holds_items: 0 });

  assert.equal(state.kotStatus, "pending");
  assert.equal(state.readyAtEqualsSentAt, false);
  assert.equal(state.inPreparingQueue, true);
  assert.equal(state.orderItemStatus, "preparing");
  assert.equal(isInPreparingQueue("pending", { made_on_send: 0 }), true);
  assert.equal(isInPreparingQueue("preparing", { made_on_send: 0 }), true);
  assert.equal(isInPreparingQueue("ready", { made_on_send: 0 }), false);
});

test("holds_items: pass/expo stations hold ready items until the waiter collects", () => {
  const state = deriveSendState({ made_on_send: 0, holds_items: 1 });
  assert.equal(state.held, true);
  assert.equal(state.kotStatus, "pending", "still waits for normal prep");
  assert.equal(state.orderItemStatus, "preparing", "order items are not completed yet");
});

test("holds_items: a made-on-send + holds station is ready at send but the items wait for collection", () => {
  const state = deriveSendState({ made_on_send: 1, holds_items: 1 });
  assert.equal(state.kotStatus, "ready");
  assert.equal(state.readyAtEqualsSentAt, true);
  assert.equal(state.held, true);
  assert.equal(state.orderItemStatus, "held", "held: released only when the waiter collects (served)");
  assert.equal(state.inPreparingQueue, false, "held tickets never sit in the preparing queue");
});

test("made-on-send: bare flag form and station object form agree", () => {
  assert.deepEqual(deriveSendState(1), deriveSendState({ made_on_send: 1 }));
  assert.deepEqual(deriveSendState(0), deriveSendState({ made_on_send: 0 }));
  assert.equal(deriveSendState(1, true).held, true);
  assert.equal(deriveSendState(1, false).held, false);
});
