/**
 * Phase 3 backend: the takeaway board unions POS + guest takeaway orders.
 *
 * Stub-pool only (no MySQL). Proves:
 *  - `guestTakeawayBoardState` derives new/preparing/ready/collected from
 *    the qr_orders status column,
 *  - `listTakeawayOrdersDB` returns POS rows untouched AND guest takeaway
 *    rows with the same field names (`source: "guest"`, `order_type:
 *    "takeaway"`, `table_id: null`, `token_no` = guest order id,
 *    customer/pickup fields, `notes` carrying pickup/customer, `board_state`
 *    and `eta` — null when the order has no KOTs).
 */

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../../src/db/pool");
const menuChannel = require("../../src/services/menu_channel.service");

const TENANT_ID = 7;

test("guestTakeawayBoardState derives the board state from status", () => {
  assert.equal(menuChannel.guestTakeawayBoardState("created"), "new");
  assert.equal(menuChannel.guestTakeawayBoardState("preparing"), "preparing");
  assert.equal(menuChannel.guestTakeawayBoardState("ready"), "ready");
  assert.equal(menuChannel.guestTakeawayBoardState("completed"), "collected");
  assert.equal(menuChannel.guestTakeawayBoardState("served"), "collected");
  assert.equal(menuChannel.guestTakeawayBoardState({ status: "ready" }), "ready");
  assert.equal(menuChannel.guestTakeawayBoardState(null), "new");
  assert.equal(menuChannel.guestTakeawayBoardState("weird"), "new");
});

test("the board unions POS and guest takeaway orders in one list", async () => {
  const posRow = {
    id: 10,
    token_no: 3,
    table_id: null,
    order_type: "takeaway",
    source: "pos",
    status: "created",
    payment_status: "pending",
    kitchen_status: "preparing",
    created_at: new Date("2026-11-07T09:00:00Z"),
    notes: "POS note",
    customer_type: "WALKIN",
    item_count: 2,
    amount: 450,
  };
  const guestRow = {
    id: 77,
    date: new Date("2026-11-07T10:00:00Z"),
    customer_type: "CUSTOMER",
    customer_id: "9999999999",
    status: "created",
    payment_status: "pending",
    total_amount: 110,
    customer_name: "Asha",
    pickup_time: new Date("2026-11-07T11:00:00Z"),
    item_count: 3,
  };

  pool.setPool({
    query: async (sql, params = []) => {
      if (/FROM orders o/i.test(sql) && /order_type = 'takeaway'/i.test(sql)) return [posRow];
      if (/FROM qr_orders q/i.test(sql) && /delivery_type = 'takeaway'/i.test(sql)) return [guestRow];
      // deriveEtaForOrder: no KOT batches -> null ETA (no FROM kot_batches match below)
      if (/FROM kot_batches/i.test(sql)) return [];
      return [];
    },
  });

  try {
    const board = await menuChannel.listTakeawayOrdersDB(TENANT_ID, { limit: 100 });
    assert.equal(board.length, 2, "POS + guest rows in one response");

    // Newest first (created_at DESC) — guest order is later.
    assert.equal(board[0].source, "guest");
    assert.equal(board[1].source, "pos");

    const pos = board.find((r) => r.source === "pos");
    assert.equal(pos.id, 10);
    assert.equal(pos.token_no, 3, "POS token untouched");
    assert.equal(pos.board_state, "preparing");
    assert.equal(pos.amount, 450);
    assert.equal(pos.notes, "POS note", "POS notes untouched");
    assert.equal(pos.customer_name, null, "POS rows carry null guest fields");
    assert.equal(pos.eta, null);

    const guest = board.find((r) => r.source === "guest");
    assert.equal(guest.id, 77);
    assert.equal(guest.token_no, 77, "token_no carries the guest order id");
    assert.equal(guest.table_id, null);
    assert.equal(guest.order_type, "takeaway");
    assert.equal(guest.status, "created");
    assert.equal(guest.payment_status, "pending");
    assert.equal(guest.customer_type, "CUSTOMER");
    assert.equal(guest.item_count, 3);
    assert.equal(guest.amount, 110, "amount is the guest payable (incl. packing)");
    assert.equal(guest.customer_name, "Asha");
    assert.equal(guest.customer_phone, "9999999999");
    assert.ok(guest.pickup_time, "pickup_time is exposed");
    assert.equal(guest.board_state, "new", "created -> new");
    assert.equal(guest.eta, null, "no KOTs yet -> null ETA");
    assert.match(String(guest.notes), /Pickup/);
    assert.match(String(guest.notes), /Asha/);
  } finally {
    pool.setPool(null);
  }
});

test("guest board rows carry preparing/ready/collected board states", async () => {
  pool.setPool({
    query: async (sql) => {
      if (/FROM orders o/i.test(sql)) return [];
      if (/FROM qr_orders q/i.test(sql)) {
        return [
          {
            id: 1,
            date: new Date("2026-11-07T08:00:00Z"),
            customer_type: "CUSTOMER",
            customer_id: "1111111111",
            status: "preparing",
            payment_status: "pending",
            total_amount: 50,
            customer_name: "Bala",
            pickup_time: null,
            item_count: 1,
          },
          {
            id: 2,
            date: new Date("2026-11-07T08:30:00Z"),
            customer_type: "CUSTOMER",
            customer_id: "2222222222",
            status: "ready",
            payment_status: "pending",
            total_amount: 60,
            customer_name: "Chet",
            pickup_time: null,
            item_count: 1,
          },
          {
            id: 3,
            date: new Date("2026-11-07T09:30:00Z"),
            customer_type: "CUSTOMER",
            customer_id: "3333333333",
            status: "completed",
            payment_status: "paid",
            total_amount: 70,
            customer_name: "Devi",
            pickup_time: null,
            item_count: 1,
          },
        ];
      }
      if (/FROM kot_batches/i.test(sql)) return [];
      return [];
    },
  });

  try {
    const board = await menuChannel.listTakeawayOrdersDB(TENANT_ID, { limit: 100 });
    const byId = new Map(board.map((r) => [r.id, r]));
    assert.equal(byId.get(1).board_state, "preparing");
    assert.equal(byId.get(2).board_state, "ready");
    assert.equal(byId.get(3).board_state, "collected");
    assert.equal(byId.get(2).is_ready, true);
    assert.equal(byId.get(1).is_ready, false);
    assert.equal(byId.get(1).notes, "Guest: Bala", "notes without a pickup time carry the guest name");
  } finally {
    pool.setPool(null);
  }
});

test("a pre-041 database without the takeaway columns does not break the board", async () => {
  const posRow = {
    id: 5,
    token_no: 1,
    table_id: null,
    order_type: "takeaway",
    source: "pos",
    status: "created",
    payment_status: "pending",
    kitchen_status: "none",
    created_at: new Date("2026-11-07T07:00:00Z"),
    notes: null,
    customer_type: "WALKIN",
    item_count: 1,
    amount: 100,
  };
  pool.setPool({
    query: async (sql) => {
      if (/FROM orders o/i.test(sql)) return [posRow];
      if (/FROM qr_orders q/i.test(sql)) {
        const err = new Error("Unknown column 'delivery_type'");
        err.code = "ER_BAD_FIELD_ERROR";
        throw err;
      }
      return [];
    },
  });

  try {
    const board = await menuChannel.listTakeawayOrdersDB(TENANT_ID, { limit: 100 });
    assert.equal(board.length, 1, "POS rows still served when the guest query fails");
    assert.equal(board[0].source, "pos");
  } finally {
    pool.setPool(null);
  }
});
