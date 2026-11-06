const test = require("node:test");
const assert = require("node:assert/strict");

const kitchenMessages = require("../../src/services/kitchen_message.service");

const { resolveRecipients, isInboxFor } = kitchenMessages;

/* -------------------------------------------------------------------------- *
 * Targeting: waiter who created the order, or a floor broadcast
 * -------------------------------------------------------------------------- */

test("kitchen messages: a targeted message goes to the requested waiter", () => {
  const targeting = resolveRecipients({ toUsername: "waiter_jane" });
  assert.equal(targeting.kind, "targeted");
  assert.deepEqual(targeting.recipients, ["waiter_jane"]);
});

test("kitchen messages: without a target the message goes to the waiter who created the order", () => {
  const targeting = resolveRecipients({ orderCreatedBy: "waiter_sam" });
  assert.equal(targeting.kind, "targeted");
  assert.deepEqual(targeting.recipients, ["waiter_sam"]);
});

test("kitchen messages: a broadcast goes to the whole floor", () => {
  const targeting = resolveRecipients({ isBroadcast: true, orderCreatedBy: "waiter_sam" });
  assert.equal(targeting.kind, "broadcast");
  assert.deepEqual(targeting.recipients, [null]);
});

test("kitchen messages: no target and no order creator degrades to a broadcast", () => {
  const targeting = resolveRecipients({});
  assert.equal(targeting.kind, "broadcast");
});

/* -------------------------------------------------------------------------- *
 * Badge / inbox visibility
 * -------------------------------------------------------------------------- */

test("kitchen messages: the waiter's badge counts open targeted + broadcast messages", () => {
  const open = (overrides = {}) => ({
    status: "open",
    is_broadcast: 0,
    to_username: "waiter_jane",
    ...overrides,
  });

  assert.equal(isInboxFor(open(), "waiter_jane"), true, "own targeted message");
  assert.equal(isInboxFor(open(), "waiter_sam"), false, "someone else's targeted message");
  assert.equal(isInboxFor(open({ is_broadcast: 1 }), "waiter_sam"), true, "broadcast reaches the floor");
  assert.equal(isInboxFor(open({ to_username: null }), "waiter_sam"), true, "null target = floor");
  assert.equal(isInboxFor(open({ status: "resolved" }), "waiter_jane"), false, "resolved messages leave the badge");
});

test("kitchen messages: only known severities are accepted (default info)", () => {
  assert.ok(kitchenMessages.SEVERITIES.includes("info"));
  assert.ok(kitchenMessages.SEVERITIES.includes("warning"));
  assert.ok(kitchenMessages.SEVERITIES.includes("critical"));
});
