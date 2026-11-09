/**
 * KOT fire idempotency + recall atomicity.
 * No live MySQL: db.setPool() is installed per test and cleared afterwards.
 */
process.env.NODE_ENV = "test";

const test = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../../src/db/pool");
const kot = require("../../src/services/kot.service");
const kotController = require("../../src/controllers/kot.controller");

test.afterEach(() => {
  pool.setPool(null);
});

/* -------------------------------------------------- stubbed fire ------- */

function makeFireStub() {
  let kotSeqSeq = 0;
  const batches = [];
  const batchItems = [];
  const rows = (...r) => [r[0] || [], []];
  const conn = {
    async query(sql, params = []) {
      const s = String(sql);
      // Double-fire guard: live (order_item, station) pairs.
      if (/JOIN\s+kot_batches/i.test(s) && /kbi\.order_item_id/i.test(s)) {
        const wanted = new Set(params.slice(2).map(Number));
        const live = [];
        for (const bi of batchItems) {
          if (!wanted.has(Number(bi.order_item_id))) continue;
          const batch = batches.find((b) => Number(b.id) === Number(bi.batch_id));
          if (!batch) continue;
          if (batch.status === "cancelled" || batch.status === "recalled") continue;
          live.push({
            order_item_id: bi.order_item_id,
            batch_id: bi.batch_id,
            station_id: batch.station_id,
          });
        }
        return rows(live);
      }
      // Replay loader: existing tickets.
      if (/FROM\s+kot_batches\s+kb/i.test(s) && /JOIN\s+kitchen_stations/i.test(s)) {
        const wanted = new Set(params.slice(1).map(Number));
        return rows(
          batches
            .filter((b) => wanted.has(Number(b.id)))
            .map((b) => ({
              id: b.id,
              order_id: b.order_id,
              station_id: b.station_id,
              kot_number: b.kot_number,
              status: b.status,
              priority: b.priority,
              sent_at: b.sent_at,
              started_at: b.started_at,
              ready_at: b.ready_at,
              business_date: b.business_date,
              station_code: b.station_code,
              item_count: b.item_count,
              prep_seconds_total: b.prep_seconds_total,
              throttled: 0,
              station_name: "Grill",
              station_code_name: b.station_code,
            }))
        );
      }
      if (/FROM\s+kot_batch_items/i.test(s) && /batch_id\s+IN/i.test(s) && !/JOIN/i.test(s)) {
        const wanted = new Set(params.slice(1).map(Number));
        return rows(
          batchItems
            .filter((bi) => wanted.has(Number(bi.batch_id)))
            .map((bi) => ({
              batch_id: bi.batch_id,
              order_item_id: bi.order_item_id,
              menu_item_id: bi.menu_item_id,
              title: bi.title,
              variant_title: bi.variant_title,
              quantity: bi.quantity,
              notes: bi.notes,
              addons: bi.addons,
              prep_seconds_estimate: bi.prep_seconds_estimate,
            }))
        );
      }
      if (/FROM orders\s/i.test(s)) {
        return rows([
          {
            id: 10,
            token_no: 3,
            date: new Date(),
            delivery_type: null,
            customer_type: "WALKIN",
            customer_id: null,
            table_id: null,
            status: "created",
            outlet_id: null,
          },
        ]);
      }
      if (/FROM order_items oi/i.test(s)) {
        return rows([
          {
            id: 100,
            item_id: 5,
            variant_id: null,
            quantity: 2,
            status: "created",
            notes: null,
            addons: null,
            price: 199,
            title: "Paneer",
            category: null,
            variant_title: null,
          },
        ]);
      }
      if (/FROM business_days/i.test(s)) return rows([]);
      if (/SELECT CURDATE/i.test(s)) return rows([{ d: "2026-11-06" }]);
      if (/FROM dish_station_routes/i.test(s)) {
        return rows([{ menu_item_id: 5, station_id: 1, priority: 100, prep_seconds: 240 }]);
      }
      if (/FROM kitchen_stations/i.test(s)) {
        return rows([
          {
            id: 1,
            name: "Grill",
            code: "GRILL",
            color: null,
            is_bar: 0,
            made_on_send: 0,
            holds_items: 0,
            is_default: 1,
            is_active: 1,
          },
        ]);
      }
      if (/INSERT INTO kot_sequences/i.test(s)) {
        kotSeqSeq += 1;
        return rows([]);
      }
      if (/SELECT sequence_no/i.test(s)) return rows([{ sequence_no: kotSeqSeq }]);
      if (/SELECT id FROM kot_batches WHERE.*kot_number/i.test(s)) return rows([]);
      if (/UPDATE kot_sequences/i.test(s)) return rows([]);
      if (/SELECT COUNT\(\*\) AS open_count/i.test(s)) return rows([{ open_count: 0 }]);
      if (/SELECT TIMESTAMPDIFF.*prep_seconds/i.test(s)) return rows([]);
      if (/INSERT INTO kot_batches/i.test(s)) {
        const insertId = batches.length + 1;
        // params: tenant, outlet, order, station, kot, status, priority, notes,
        // sent, started, ready, date, code, count, prep, createdBy
        batches.push({
          id: insertId,
          order_id: params[2],
          station_id: params[3],
          kot_number: params[4],
          status: params[5],
          priority: params[6],
          sent_at: params[8],
          started_at: params[9],
          ready_at: params[10],
          business_date: params[11],
          station_code: params[12],
          item_count: params[13],
          prep_seconds_total: params[14],
        });
        // conn.query resolves to [ResultSetHeader, fields] for INSERT.
        return [{ insertId }, []];
      }
      if (/INSERT INTO kot_batch_items/i.test(s)) {
        batchItems.push({
          batch_id: params[1],
          order_item_id: params[2],
          menu_item_id: params[3],
          title: params[4],
          variant_title: params[5],
          quantity: params[6],
          notes: params[7],
          addons: params[8],
          prep_seconds_estimate: params[10],
        });
        return rows([]);
      }
      if (/UPDATE order_items SET status/i.test(s)) return rows([]);
      if (/FROM menu_items mi/i.test(s) && /categories c/i.test(s)) return rows([]);
      return rows([]);
    },
  };
  return { batches, batchItems, conn };
}

test("fire: double-fire replays the existing ticket, no second batch insert", async () => {
  const { batches, batchItems, conn } = makeFireStub();
  pool.setPool({
    query: async () => [],
    queryOne: async () => null,
    withTransaction: async (fn) => fn(conn),
  });

  const first = await kot.fireOrderToKitchen(7, 10, { print: false });
  assert.equal(first.batches.length, 1);
  assert.equal(first.replayed, false);
  assert.equal(batches.length, 1);
  assert.equal(batchItems.length, 1);

  const second = await kot.fireOrderToKitchen(7, 10, {
    print: false,
    clientRequestId: "fire-key-1",
  });
  assert.equal(second.replayed, true);
  assert.equal(second.batches.length, 1);
  assert.equal(second.batches[0].id, first.batches[0].id);
  assert.equal(second.batches[0].kot_number, first.batches[0].kot_number);
  // No second insert happened on the replay.
  assert.equal(batches.length, 1);
  assert.equal(batchItems.length, 1);
  // The already-fired pair is reported in skipped.
  assert.ok(second.skipped.some((entry) => entry.reason === "already_fired"));
});

test("fire: idempotency key is accepted and echoed (header/body fallback)", async () => {
  const { conn } = makeFireStub();
  pool.setPool({
    query: async () => [],
    queryOne: async () => null,
    withTransaction: async (fn) => fn(conn),
  });
  const result = await kot.fireOrderToKitchen(7, 10, {
    print: false,
    clientRequestId: "order-99-fire",
  });
  assert.equal(result.client_request_id, "order-99-fire");

  assert.equal(
    kotController.readIdempotencyKey({
      get: (name) => (name === "Idempotency-Key" ? "header-key" : null),
      body: { client_request_id: "body-key" },
    }),
    "header-key"
  );
  assert.equal(
    kotController.readIdempotencyKey({
      get: () => null,
      body: { client_request_id: "body-key" },
    }),
    "body-key"
  );
});

/* ------------------------------------------------- recall atomicity ---- */

test("recall: recalled_by / recall_reason are written in the same transaction", async () => {
  const { query, queryOne } = { query: null, queryOne: null };
  void query;
  void queryOne;
  let poolQueryCalls = 0;
  const connQueries = [];
  const conn = {
    async query(sql, params = []) {
      const s = String(sql);
      connQueries.push(s);
      if (/FROM kot_batches/i.test(s) && /FOR UPDATE/i.test(s)) {
        return [
          [
            {
              id: 3,
              status: "served",
              station_id: 1,
              order_id: 10,
              kot_number: "GRILL-20261106-001",
              sent_at: new Date("2026-11-06T10:00:00.000Z"),
              started_at: new Date("2026-11-06T10:00:00.000Z"),
              ready_at: new Date("2026-11-06T10:05:00.000Z"),
              served_at: new Date("2026-11-06T10:10:00.000Z"),
              cancelled_at: null,
              recalled_at: null,
            },
          ],
          [],
        ];
      }
      return [[], []];
    },
  };
  pool.setPool({
    query: async (sql) => {
      poolQueryCalls += 1;
      throw new Error(`unexpected pooled query in recall path: ${sql}`);
    },
    queryOne: async () => null,
    withTransaction: async (fn) => fn(conn),
  });

  const batch = await kot.recallBatch(7, 3, { actor: "chef", reason: "wrong dish" });
  assert.equal(batch.status, "recalled");
  assert.equal(batch.recalled_by, "chef");
  assert.equal(batch.recall_reason, "wrong dish");
  // No pooled (out-of-transaction) query ran.
  assert.equal(poolQueryCalls, 0);
  // The recall bookkeeping UPDATE ran on the transaction connection.
  assert.ok(
    connQueries.some((sql) => /recalled_by\s*=\s*\?/i.test(sql) && /recall_reason/i.test(sql))
  );
});
