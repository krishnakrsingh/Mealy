/**
 * Delivery-specific menu (backlog 8.9).
 *
 * The channel logic of `qrmenu.service.js`: a menu may serve one ordering
 * channel (dine_in / takeaway / delivery / aggregator), and a mapping may
 * carry a per channel price override. Everything here is pure.
 */

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const qrmenu = require("../../src/services/qrmenu.service");

test("the channel list covers dine-in, takeaway, delivery and the aggregators", () => {
  assert.deepEqual([...qrmenu.MENU_CHANNELS].sort(), [
    "aggregator",
    "all",
    "delivery",
    "dine_in",
    "takeaway",
  ]);
});

test("normalizeChannel maps the delivery channels to their canonical form", () => {
  assert.equal(qrmenu.normalizeChannel("delivery"), "delivery");
  assert.equal(qrmenu.normalizeChannel("DELIVERY"), "delivery");
  assert.equal(qrmenu.normalizeChannel(" delivery "), "delivery");
  assert.equal(qrmenu.normalizeChannel("takeaway"), "takeaway");
  assert.equal(qrmenu.normalizeChannel("dine_in"), "dine_in");
  assert.equal(qrmenu.normalizeChannel("dine-in"), "all", "an unknown channel is not invented");
  assert.equal(qrmenu.normalizeChannel("aggregator"), "aggregator");
  assert.equal(qrmenu.normalizeChannel(""), "all");
  assert.equal(qrmenu.normalizeChannel(null), "all");
  assert.equal(qrmenu.normalizeChannel(undefined), "all");
});

test("a channel menu serves only its own channel; 'all' serves everything", () => {
  const deliveryMenu = { channel: "delivery" };
  assert.equal(qrmenu.menuServesChannel(deliveryMenu, "delivery"), true);
  assert.equal(qrmenu.menuServesChannel(deliveryMenu, "dine_in"), false);
  assert.equal(qrmenu.menuServesChannel(deliveryMenu, "takeaway"), false);

  assert.equal(qrmenu.menuServesChannel({ channel: "all" }, "delivery"), true);
  assert.equal(qrmenu.menuServesChannel({ channel: "aggregator" }, "delivery"), false);
  // legacy row without a channel behaves like "all"
  assert.equal(qrmenu.menuServesChannel({}, "delivery"), true);
  assert.equal(qrmenu.menuServesChannel(null, "delivery"), true);
});

test("parseChannelOverrides keeps finite, non-negative numbers per channel", () => {
  assert.deepEqual(qrmenu.parseChannelOverrides('{"delivery": 249.5, "aggregator": 299}'), {
    delivery: 249.5,
    aggregator: 299,
  });
  // malformed JSON → no override, never a crash
  assert.deepEqual(qrmenu.parseChannelOverrides("{not json"), {});
  assert.deepEqual(qrmenu.parseChannelOverrides(null), {});
  assert.deepEqual(qrmenu.parseChannelOverrides(undefined), {});
  assert.deepEqual(qrmenu.parseChannelOverrides("[1,2]"), {});
  // garbage values are dropped
  assert.deepEqual(qrmenu.parseChannelOverrides({ delivery: "abc" }), {});
  // negative prices are rejected
  assert.deepEqual(qrmenu.parseChannelOverrides({ delivery: -5 }), {});
  // keys are normalised
  assert.deepEqual(qrmenu.parseChannelOverrides({ DELIVERY: 10 }), { delivery: 10 });
});

test("the delivery checkout sees the channel price, other channels do not", () => {
  const mapRow = {
    price_override: null,
    channel_price_overrides: JSON.stringify({ delivery: 249, aggregator: 279 }),
  };
  assert.equal(qrmenu.resolveChannelPrice(mapRow, "delivery", 199), 249);
  assert.equal(qrmenu.resolveChannelPrice(mapRow, "aggregator", 199), 279);
  // dine_in / takeaway fall back to the base price
  assert.equal(qrmenu.resolveChannelPrice(mapRow, "dine_in", 199), 199);
  assert.equal(qrmenu.resolveChannelPrice(mapRow, "takeaway", 199), 199);
});

test("precedence: channel override beats the mapping override beats the base price", () => {
  const withBoth = {
    price_override: 189,
    channel_price_overrides: JSON.stringify({ delivery: 249 }),
  };
  assert.equal(qrmenu.resolveChannelPrice(withBoth, "delivery", 199), 249);

  const onlyMapping = { price_override: 189, channel_price_overrides: null };
  assert.equal(qrmenu.resolveChannelPrice(onlyMapping, "delivery", 199), 189);

  assert.equal(qrmenu.resolveChannelPrice(null, "delivery", 199), 199);
});

test("an exact channel mapping beats an 'all' mapping for the channel price", () => {
  const rows = [
    { menu_id: 1, channel: "all", price_override: 100, channel_price_overrides: null },
    { menu_id: 2, channel: "delivery", price_override: 140, channel_price_overrides: null },
  ];

  const chosenDelivery = qrmenu.pickChannelMapping(rows, "delivery");
  assert.equal(chosenDelivery.menu_id, 2);
  assert.equal(chosenDelivery.channel, "delivery");
  assert.equal(qrmenu.resolveChannelPrice(chosenDelivery, "delivery", 120), 140);

  // the dining checkout keeps the all-menu mapping
  const chosenDineIn = qrmenu.pickChannelMapping(rows, "dine_in");
  assert.equal(chosenDineIn.menu_id, 1);
  assert.equal(qrmenu.resolveChannelPrice(chosenDineIn, "dine_in", 120), 100);
});

test("a delivery-only price never leaks into the dine-in checkout", () => {
  const rows = [{ menu_id: 9, channel: "delivery", price_override: null, channel_price_overrides: '{"delivery": 350}' }];
  const chosen = qrmenu.pickChannelMapping(rows, "dine_in");
  // the delivery-only mapping is not eligible for dine_in at all
  assert.equal(chosen, null);
  assert.equal(qrmenu.resolveChannelPrice(chosen, "dine_in", 250), 250);
});
