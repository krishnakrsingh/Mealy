/**
 * The takeaway board (6.17).
 *
 * The board walks an order along new → preparing → ready → collected. The
 * state machine is pure, so these tests are DB independent.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const {
  TAKEAWAY_STATES,
  takeawayBoardState,
  canTakeawayTransition,
  takeawayKitchenStatus,
} = require("../../src/services/menu_channel.service");

test("the board walks the four states in order", () => {
  assert.deepEqual(TAKEAWAY_STATES, ["new", "preparing", "ready", "collected"]);
});

test("the board state of an order is derived from its kitchen status", () => {
  assert.equal(takeawayBoardState({ kitchen_status: "none" }), "new");
  assert.equal(takeawayBoardState({ kitchen_status: "pending" }), "new");
  assert.equal(takeawayBoardState({}), "new");
  assert.equal(takeawayBoardState({ kitchen_status: "preparing" }), "preparing");
  assert.equal(takeawayBoardState({ kitchen_status: "ready" }), "ready");
  assert.equal(takeawayBoardState({ kitchen_status: "collected" }), "collected");
});

test("a cancelled order has left the board", () => {
  assert.equal(takeawayBoardState({ status: "cancelled", kitchen_status: "ready" }), "collected");
});

test("an unknown kitchen status is a new order", () => {
  assert.equal(takeawayBoardState({ kitchen_status: "weird" }), "new");
});

test("the board only moves forward", () => {
  assert.ok(canTakeawayTransition("new", "preparing"));
  assert.ok(canTakeawayTransition("new", "ready"));
  assert.ok(canTakeawayTransition("preparing", "ready"));
  assert.ok(canTakeawayTransition("ready", "collected"));

  assert.equal(canTakeawayTransition("ready", "new"), false);
  assert.equal(canTakeawayTransition("ready", "preparing"), false);
  assert.equal(canTakeawayTransition("collected", "ready"), false);
  assert.equal(canTakeawayTransition("new", "new"), false);
});

test("only a ready order can be collected", () => {
  assert.equal(canTakeawayTransition("new", "collected"), false);
  assert.equal(canTakeawayTransition("preparing", "collected"), false);
  assert.ok(canTakeawayTransition("ready", "collected"));
});

test("an unknown state never transitions", () => {
  assert.equal(canTakeawayTransition("nope", "ready"), false);
  assert.equal(canTakeawayTransition("ready", "nope"), false);
});

test("the board state maps onto the kitchen status of the order", () => {
  assert.equal(takeawayKitchenStatus("new"), "pending");
  assert.equal(takeawayKitchenStatus("preparing"), "preparing");
  assert.equal(takeawayKitchenStatus("ready"), "ready");
  assert.equal(takeawayKitchenStatus("collected"), "collected");
});
