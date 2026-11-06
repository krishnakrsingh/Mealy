/**
 * Guest "now serving" token board (backlog 6.15).
 *
 * THE REDUCTION RULE: the payload carries tokens and states only — no prices,
 * no customer names, no phones, no order ids. (The rule of B6's
 * `display.service.js` is reused, not reimplemented.)
 */

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const tokenBoard = require("../../src/services/token_board.service");
const display = require("../../src/services/display.service");

const NOW = new Date("2026-10-23T13:05:00.000Z");

test("the token line carries the token, the state and the elapsed minutes only", () => {
  const line = tokenBoard.toTokenLine(
    {
      token_no: "007",
      status: "ready",
      date: new Date(NOW.getTime() - 4 * 60000).toISOString(),
      // sensitive columns an order row would carry — they must be dropped
      total: 430,
      grand_total: 430,
      customer_name: "Rahul",
      customer_phone: "9876543210",
      order_id: 9182,
    },
    NOW
  );

  assert.deepEqual(line, { token: "007", state: "ready", elapsed_minutes: 4 });
  assert.equal("total" in line, false);
  assert.equal("customer_name" in line, false);
  assert.equal("customer_phone" in line, false);
  assert.equal("order_id" in line, false);
});

test("an order without a token never appears on the board", () => {
  assert.equal(tokenBoard.toTokenLine({ token_no: null, status: "ready" }, NOW), null);
  assert.equal(tokenBoard.toTokenLine({ token_no: undefined, status: "ready" }, NOW), null);
});

test("served orders are dropped; ready and preparing are separated", () => {
  const orders = [
    { token_no: "4", status: "in_preparation", date: new Date(NOW.getTime() - 2 * 60000).toISOString() },
    { token_no: "3", status: "ready", date: new Date(NOW.getTime() - 6 * 60000).toISOString() },
    { token_no: "2", status: "ready", date: new Date(NOW.getTime() - 1 * 60000).toISOString() },
    { token_no: "1", status: "completed", date: new Date(NOW.getTime() - 9 * 60000).toISOString() },
    { token_no: "0", status: "cancelled", date: new Date(NOW.getTime() - 3 * 60000).toISOString() },
  ];

  const board = tokenBoard.buildTokenBoardPayload({
    outlet: { id: 5, name: "Downtown" },
    brand: { name: "Restro" },
    orders,
    now: NOW,
  });

  assert.deepEqual(
    board.ready.map((line) => line.token),
    ["3", "2"],
    "the oldest ready token is served first"
  );
  assert.deepEqual(board.preparing, ["4"]);
  assert.equal(board.counts.ready, 2);
  assert.equal(board.counts.preparing, 1);
  assert.equal(board.counts.now_serving, 0);
});

test("the payload never leaks a price or a name at the top level either", () => {
  const board = tokenBoard.buildTokenBoardPayload({
    outlet: { id: 5, name: "Downtown" },
    brand: { name: "Restro", logo_url: "https://x/logo.png" },
    orders: [
      { token_no: "9", status: "ready", date: new Date(NOW.getTime() - 60000).toISOString(), total: 999 },
    ],
    nowServing: [{ token_no: "7", state: "called", called_at: NOW.toISOString() }],
    now: NOW,
  });

  const raw = JSON.stringify(board);
  assert.equal(raw.includes('"total"'), false, "no price anywhere in the payload");
  assert.equal(raw.includes("999"), false);
  assert.equal(raw.includes("customer_name"), false);
  assert.equal(raw.includes("Rahul"), false);
  assert.equal(raw.includes("987"), false);
  assert.equal(raw.includes('"phone"'), false);

  // the "now serving" line is equally reduced (token + state + time only)
  assert.deepEqual(board.now_serving, [
    { token: "7", state: "called", called_at: NOW.toISOString() },
  ]);

  // everything is display-grade: brand, outlet, clock and tokens
  assert.equal(board.outlet.name, "Downtown");
  assert.equal(board.brand.name, "Restro");
  assert.equal(board.refresh_interval_ms, tokenBoard.REFRESH_INTERVAL_MS);
  assert.ok(board.clock.time);
});

test("the board prep lines are reduced to plain tokens", () => {
  const board = tokenBoard.buildTokenBoardPayload({
    outlet: { id: 5, name: "Downtown" },
    brand: {},
    orders: [{ token_no: "11", status: "created", date: new Date(NOW.getTime() - 30000).toISOString() }],
    now: NOW,
  });

  assert.deepEqual(board.preparing_detail, [
    { token: "11", state: display.DISPLAY_STATES.PREPARING, elapsed_minutes: 0 },
  ]);
  assert.deepEqual(board.preparing, ["11"]);
});

test("the board is addressed by the outlet display token, and a wrong token is refused", async () => {
  poolFallback();

  await assert.rejects(
    () => tokenBoard.requireOutletForBoard({ token: "nope" }),
    (error) => error.code === "BOARD_TOKEN_INVALID" || error.code === "OUTLET_NOT_FOUND"
  );
});

function poolFallback() {
  const pool = require("../../src/db/pool");
  pool.setPool({ query: async () => [], queryOne: async () => null });
}
