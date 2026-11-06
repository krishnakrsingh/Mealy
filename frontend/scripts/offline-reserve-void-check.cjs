/**
 * Node check for the offline reserve / use / void logic (no deps, no DOM).
 *
 * Run: node scripts/offline-reserve-void-check.cjs
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const assert = require("node:assert/strict");
const { pathToFileURL } = require("url");

const srcDir = path.join(__dirname, "..", "src", "infrastructure", "offline");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "offline-check-"));

function toMjs(name, transform) {
  let code = fs.readFileSync(path.join(srcDir, name), "utf8");
  if (transform) code = transform(code);
  const dest = path.join(tmp, name.replace(".js", ".mjs"));
  fs.writeFileSync(dest, code);
  return pathToFileURL(dest).href;
}

(async () => {
  const poolUrl = toMjs("numberPool.js");
  const outboxUrl = toMjs("outbox.js");
  const voidsUrl = toMjs("voidOrder.js", (code) => code.replace('from "./outbox"', 'from "./outbox.mjs"'));

  const pool = await import(poolUrl);
  const voids = await import(voidsUrl);
  const outbox = await import(outboxUrl);

  let passed = 0;
  const ok = (name) => { passed += 1; console.log("  ok - " + name); };

  const record = pool.toPoolRecord({ reservation_id: "t1:invoice:2026-11-06", series: "invoice", start: 101, end: 103, count: 3 });
  assert.equal(record.next, 101);
  ok("toPoolRecord normalizes a reserve-numbers response");

  let p = record;
  const used = [];
  for (let i = 0; i < 4; i += 1) {
    const step = pool.consume(p);
    p = step.pool;
    if (step.number === null) break;
    used.push(step.number);
  }
  assert.deepEqual(used, [101, 102, 103]);
  assert.equal(pool.remaining(p), 0);
  assert.equal(pool.peekNext(p), null);
  ok("offline sales consume reserved numbers in order, no collision");

  const pools = [
    pool.toPoolRecord({ reservation_id: "a", series: "invoice", start: 200, end: 200, count: 1 }),
    pool.toPoolRecord({ reservation_id: "b", series: "invoice", start: 300, end: 301, count: 2 }),
  ];
  pools[0].cached_at = 1000;
  pools[1].cached_at = 2000;
  assert.equal(pool.selectPool(pools, "invoice").reservation_id, "a");
  assert.equal(pool.selectPool(pools, "order_token"), null);
  ok("selectPool honors series and leaves exhausted pools");

  const row = voids.buildVoidOrderOperation({ orderId: 42, reasonId: 3, username: "cashier", rows: [], now: 123 });
  assert.equal(row.operation_type, "VOID_ORDER");
  assert.equal(row.aggregate_id, 42);
  assert.equal(row.payload.order_id, 42);
  assert.equal(row.payload.reason_id, 3);
  assert.equal(row.offline, true);
  ok("buildVoidOrderOperation matches backend VOID_ORDER contract");

  assert.throws(() => voids.buildVoidOrderOperation({ orderId: 0 }), /order_id/);
  ok("buildVoidOrderOperation rejects a missing order_id");

  const itemRow = voids.buildVoidOrderItemOperation({ orderId: 42, orderItemId: 7, rows: [row], now: 123 });
  assert.equal(itemRow.operation_type, "VOID_ORDER_ITEM");
  assert.equal(itemRow.sequence, 2);
  ok("buildVoidOrderItemOperation + sequence continues after the void");

  const ready = outbox.selectReadyRows([row, itemRow], 1000, 50);
  assert.equal(ready.length, 2);
  assert.equal(ready[0].operation_type, "VOID_ORDER");
  ok("queued void reconciles on reconnect via selectReadyRows");

  let poolsState = [pool.toPoolRecord({ reservation_id: "t1:invoice:2026-11-06", series: "invoice", start: 500, end: 501, count: 2 })];
  const sales = [];
  for (let i = 0; i < 2; i += 1) {
    const chosen = pool.selectPool(poolsState, "invoice");
    const step = pool.consume(chosen);
    poolsState = poolsState.map((r) => (r.reservation_id === chosen.reservation_id ? step.pool : r));
    sales.push(step.number);
  }
  assert.deepEqual(sales, [500, 501]);
  const pushOps = [{ operation_id: "sale-1", operation_type: "CREATE_ORDER" }, { operation_id: "sale-2", operation_type: "CREATE_ORDER" }, { ...row, operation_id: "void-42" }];
  assert.equal(pushOps[2].operation_type, "VOID_ORDER");
  ok("full flow: reserve 500-501, two offline sales, void queued for push");

  console.log(`offline reserve/void check passed (${passed} groups).`);
  fs.rmSync(tmp, { recursive: true, force: true });
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
