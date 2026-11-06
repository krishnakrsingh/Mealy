/**
 * The notification engine: dedupe keys, preference resolution and the event
 * subscribers. Pure logic only — no database is touched.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const notifications = require("../../src/services/notification.service");
const events = require("../../src/services/events.service");

test("the dedupe key is stable for the same event and entity", () => {
  const a = notifications.buildDedupeKey({
    eventKey: "order.paid",
    entityType: "order",
    entityId: 12,
    recipient: "manager",
  });
  const b = notifications.buildDedupeKey({
    eventKey: "order.paid",
    entityType: "order",
    entityId: 12,
    recipient: "manager",
  });

  assert.equal(a, b);
  assert.equal(a.length, 40);
});

test("a different entity produces a different dedupe key", () => {
  const a = notifications.buildDedupeKey({ eventKey: "order.paid", entityId: 12, recipient: "m" });
  const b = notifications.buildDedupeKey({ eventKey: "order.paid", entityId: 13, recipient: "m" });
  assert.notEqual(a, b);
});

test("a different recipient produces a different dedupe key", () => {
  const a = notifications.buildDedupeKey({ eventKey: "order.paid", entityId: 12, recipient: "a" });
  const b = notifications.buildDedupeKey({ eventKey: "order.paid", entityId: 12, recipient: "b" });
  assert.notEqual(a, b);
});

test("a different event produces a different dedupe key", () => {
  const a = notifications.buildDedupeKey({ eventKey: "order.paid", entityId: 12, recipient: "m" });
  const b = notifications.buildDedupeKey({ eventKey: "order.ready", entityId: 12, recipient: "m" });
  assert.notEqual(a, b);
});

test("the billing period is the current year and month", () => {
  const period = notifications.currentPeriod(new Date(2026, 9, 22));
  assert.equal(period, "2026-10");
});

test("a channel with no preference is enabled", () => {
  assert.equal(notifications.isChannelEnabled([], "email", "order.paid"), true);
});

test("an explicit preference wins", () => {
  const preferences = [{ channel: "email", event_key: "order.paid", enabled: false }];
  assert.equal(notifications.isChannelEnabled(preferences, "email", "order.paid"), false);
  assert.equal(notifications.isChannelEnabled(preferences, "email", "order.ready"), true);
});

test("a wildcard preference mutes every event of the channel", () => {
  const preferences = [{ channel: "sms", event_key: "*", enabled: false }];
  assert.equal(notifications.isChannelEnabled(preferences, "sms", "order.paid"), false);
  assert.equal(notifications.isChannelEnabled(preferences, "sms", "payment.failed"), false);
  assert.equal(notifications.isChannelEnabled(preferences, "email", "order.paid"), true);
});

test("an enabled preference does not mute anything", () => {
  const preferences = [{ channel: "email", event_key: "order.paid", enabled: true }];
  assert.equal(notifications.isChannelEnabled(preferences, "email", "order.paid"), true);
});

test("the engine subscribes to every domain event it supports", () => {
  const registered = events.describe();
  for (const eventName of notifications.SUBSCRIBED_EVENTS) {
    assert.ok(registered[eventName], `the engine does not listen to "${eventName}"`);
    assert.ok(
      registered[eventName].some((name) => name.startsWith("notification:")),
      `"${eventName}" has no notification handler`
    );
  }
});

test("the subscribed events are the ones the platform publishes", () => {
  assert.deepEqual([...notifications.SUBSCRIBED_EVENTS].sort(), [
    "inventory.low_stock",
    "kot.ready",
    "order.paid",
    "order.ready",
    "payment.failed",
    "refund.requested",
    "reservation.reminder_due",
  ]);
});
