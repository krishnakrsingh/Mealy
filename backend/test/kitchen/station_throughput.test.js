/**
 * FEA-03 — station throughput percentiles, throttling, promised-ready ETA.
 * Pure helpers plus the DB-backed throughput query on a stub pool.
 * No live MySQL: db.setPool() is installed per test and cleared afterwards.
 */

process.env.NODE_ENV = "test";

const test = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../../src/db/pool");
const kot = require("../../src/services/kot.service");

test.afterEach(() => {
  pool.setPool(null);
});

/* ---------------------------------------------------------------- pure --- */

test("percentile picks the nearest rank", () => {
  assert.equal(kot.percentile([1, 2, 3, 4, 5], 50), 3);
  assert.equal(kot.percentile([1, 2, 3, 4, 5], 95), 5);
  assert.equal(kot.percentile([10], 50), 10);
  assert.equal(kot.percentile([], 50), null);
});

test("summarizePrepTimes returns count + avg + p50 + p95", () => {
  const values = [600, 60, 120, 180, 240, 300, 360, 420, 480, 540];
  const summary = kot.summarizePrepTimes(values);
  assert.equal(summary.count, 10);
  assert.equal(summary.avg, 330);
  assert.equal(summary.p50, 360); // nearest-rank: floor(0.5*10) = index 5
  assert.equal(summary.p95, 600); // nearest-rank: floor(0.95*10) = index 9
  assert.equal(summary.min, 60);
  assert.equal(summary.max, 600);
  assert.deepEqual(kot.summarizePrepTimes([]), {
    count: 0,
    avg: null,
    p50: null,
    p95: null,
    min: null,
    max: null,
  });
});

test("throttle helper holds only at or above the cap", () => {
  assert.equal(kot.shouldHoldTicket(49, 50), false);
  assert.equal(kot.shouldHoldTicket(50, 50), true);
  assert.equal(kot.shouldHoldTicket(100, 50), true);
});

test("throttle limit honours options and env override", () => {
  delete process.env.KOT_MAX_TICKETS_PER_STATION;
  assert.equal(kot.resolveThrottleLimit({}), kot.DEFAULT_MAX_TICKETS_PER_STATION);
  assert.equal(kot.resolveThrottleLimit({ maxTicketsPerStation: 7 }), 7);
  process.env.KOT_MAX_TICKETS_PER_STATION = "12";
  assert.equal(kot.resolveThrottleLimit({}), 12);
  assert.equal(kot.resolveThrottleLimit({ maxTicketsPerStation: 3 }), 3);
  delete process.env.KOT_MAX_TICKETS_PER_STATION;
  assert.equal(kot.DEFAULT_MAX_TICKETS_PER_STATION, 50);
});

test("promised-ready = now + own prep + backlog x avg prep", () => {
  const now = new Date("2026-11-06T10:00:00.000Z");
  const eta = kot.computePromisedReadyAt({
    now,
    prepSecondsTotal: 240,
    pendingCount: 2,
    avgPrepSeconds: 300,
  });
  assert.equal(eta.eta_seconds, 240 + 2 * 300);
  assert.equal(eta.eta_minutes, 14);
  assert.equal(eta.promised_ready_at.toISOString(), "2026-11-06T10:14:00.000Z");

  // No prep estimate and no backlog still promises the fallback average.
  const bare = kot.computePromisedReadyAt({ now, prepSecondsTotal: 0, pendingCount: 0 });
  assert.equal(bare.eta_seconds, kot.DEFAULT_AVG_PREP_SECONDS);
});

/* --------------------------------------------------------- stubbed DB --- */

function stubPool({ ticketRows = [], pendingRows = [] } = {}) {
  const queries = [];
  return {
    queries,
    query: async (sql, params = []) => {
      queries.push({ sql: String(sql), params });
      if (/TIMESTAMPDIFF/i.test(sql) && /prep_seconds/i.test(sql) && !/pending_count/i.test(sql) && /ready_at IS NOT NULL/i.test(sql)) {
        return ticketRows;
      }
      if (/pending_count/i.test(sql)) return pendingRows;
      return [];
    },
    queryOne: async () => null,
    withTransaction: async (fn) => fn({
      query: async (sql, params = []) => {
        queries.push({ sql: String(sql), params });
        return [[], []];
      },
    }),
  };
}

test("getStationThroughput reports count + avg + p50 + p95 per station", async () => {
  const ticketRows = [
    { station_id: 1, station_name: "Grill", station_color: null, prep_seconds: 60 },
    { station_id: 1, station_name: "Grill", station_color: null, prep_seconds: 120 },
    { station_id: 1, station_name: "Grill", station_color: null, prep_seconds: 180 },
    { station_id: 1, station_name: "Grill", station_color: null, prep_seconds: 240 },
    { station_id: 1, station_name: "Grill", station_color: null, prep_seconds: 300 },
    { station_id: 2, station_name: "Bar", station_color: null, prep_seconds: 45 },
    { station_id: 2, station_name: "Bar", station_color: null, prep_seconds: 55 },
  ];
  const pendingRows = [
    { station_id: 1, pending_count: 3 },
    { station_id: 2, pending_count: 0 },
    { station_id: 9, pending_count: 1 },
  ];
  const stub = stubPool({ ticketRows, pendingRows });
  pool.setPool(stub);

  const out = await kot.getStationThroughput(7, { from: "2026-11-01 00:00:00" });
  assert.equal(out.from, "2026-11-01 00:00:00");
  const grill = out.stations.find((s) => s.station_id === 1);
  assert.equal(grill.count, 5);
  assert.equal(grill.avg_prep_seconds, 180);
  assert.equal(grill.p50_prep_seconds, 180);
  assert.equal(grill.p95_prep_seconds, 300);
  assert.equal(grill.pending_count, 3);
  const bar = out.stations.find((s) => s.station_id === 2);
  assert.equal(bar.count, 2);
  assert.equal(bar.avg_prep_seconds, 50);
  // Station with backlog but no completions in window still appears.
  assert.ok(out.stations.some((s) => s.station_id === 9 && s.count === 0 && s.pending_count === 1));
});

test("getStationThroughput defaults to month start when no window given", async () => {
  const stub = stubPool({ ticketRows: [], pendingRows: [] });
  pool.setPool(stub);
  const out = await kot.getStationThroughput(7, {});
  assert.match(out.from, /^\d{4}-\d{2}-01 00:00:00$/);
  assert.deepEqual(out.stations, []);
});

/* ------------------------------------------------------------ fire path --- */

test("fireOrderToKitchen holds the second fire when the cap is 1", async () => {
  // Minimal in-memory fake covering every query the fire path issues.
  let kotSeqSeq = 0;
  const batches = [];
  const updates = [];
  // MySQL connection shape: conn.query() resolves to [rows, fields].
  const rows = (...r) => [r[0] || [], []];
  const conn = {
    async query(sql, params = []) {
      const s = String(sql);
      if (/FROM orders\s/i.test(s)) {
        return rows([{ id: 10, token_no: 3, date: new Date(), delivery_type: null, customer_type: "WALKIN", customer_id: null, table_id: null, status: "created" }]);
      }
      if (/FROM order_items oi/i.test(s)) {
        return rows([{
          id: 100, item_id: 5, variant_id: null, quantity: 2, status: "created",
          notes: null, addons: null, price: 199, title: "Paneer", category: null, variant_title: null,
        }]);
      }
      if (/FROM business_days/i.test(s)) return rows([]);
      if (/SELECT CURDATE/i.test(s)) return rows([{ d: "2026-11-06" }]);
      if (/FROM dish_station_routes/i.test(s)) {
        return rows([{ menu_item_id: 5, station_id: 1, priority: 100, prep_seconds: 240 }]);
      }
      if (/FROM kitchen_stations/i.test(s)) {
        return rows([{
          id: 1, name: "Grill", code: "GRILL", color: null, is_bar: 0,
          made_on_send: 0, holds_items: 0, is_default: 1, is_active: 1,
        }]);
      }
      if (/INSERT INTO kot_sequences/i.test(s)) { kotSeqSeq += 1; return rows([]); }
      if (/SELECT sequence_no/i.test(s)) return rows([{ sequence_no: kotSeqSeq }]);
      if (/SELECT id FROM kot_batches WHERE.*kot_number/i.test(s)) return rows([]);
      if (/UPDATE kot_sequences/i.test(s)) return rows([]);
      if (/SELECT COUNT\(\*\) AS open_count/i.test(s)) {
        // First in-transaction count for station 1: at cap.
        return rows([{ open_count: 50 }]);
      }
      if (/SELECT TIMESTAMPDIFF.*prep_seconds/i.test(s)) return rows([]); // no history -> null avg
      if (/INSERT INTO kot_batches/i.test(s)) {
        const insertId = batches.length + 1;
        batches.push({ id: insertId, params });
        return rows([{ insertId }]);
      }
      if (/INSERT INTO kot_batch_items/i.test(s)) return rows([]);
      if (/UPDATE order_items SET status/i.test(s)) { updates.push(params); return rows([]); }
      if (/FROM menu_items mi/i.test(s) && /categories c/i.test(s)) return rows([]);
      return rows([]);
    },
  };
  pool.setPool({
    query: async () => [],
    queryOne: async () => null,
    withTransaction: async (fn) => fn(conn),
  });

  const result = await kot.fireOrderToKitchen(7, 10, { maxTicketsPerStation: 50, print: false });
  assert.equal(result.batches.length, 1);
  // Held fire: throttled + promised ETA present, order items held.
  assert.equal(result.batches[0].held, true);
  assert.equal(result.batches[0].throttled, true);
  assert.equal(result.batches[0].throttle_limit, 50);
  assert.equal(result.batches[0].pending_before, 50);
  assert.ok(result.batches[0].promised_ready_at instanceof Date);
  assert.ok(result.batches[0].eta_seconds > 0);
  assert.equal(updates[0][0], "held");
  assert.equal(result.batches[0].status, "pending");
});
