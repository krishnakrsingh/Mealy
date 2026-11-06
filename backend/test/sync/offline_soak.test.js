/**
 * FEA-02 — offline soak: a terminal that sells offline for 24 hours and
 * then reconciles must produce zero duplicates.
 *
 * Simulates 500 cash sales spread over 24 simulated hours, pushed in
 * batches of 50, with every batch replayed once (the classic "the first
 * push timed out" case). Assertions: exactly 500 orders exist, every
 * replay is recognised as a replay (never a conflict, never a new order).
 * Also: two terminals reserving number ranges get disjoint ranges.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { createMemoryAdapter } = require("./_memory-adapter");
const {
  createSyncService,
  OPERATION_TYPES,
  PROTOCOL_VERSION,
  SCHEMA_VERSION,
} = require("../../src/services/sync.service");

const TENANT_ID = 7;
const TERMINAL = "terminal-soak-0001";
const CLOCK = 1700000000000;

function cashSale(n) {
  const operationId = `soak-sale-${String(n).padStart(4, "0")}`;
  return {
    operation_id: operationId,
    operation_type: OPERATION_TYPES.CREATE_ORDER,
    sequence: n,
    offline: true,
    payload: {
      client_request_id: operationId,
      checkout: {
        cart: [{ id: 10, quantity: 2, price: 150 }],
        payments: [{ payment_method_id: 1, method_type: "cash", amount_minor: 300 }],
        totals: { total_minor: 300 },
      },
    },
  };
}

test("24h offline soak: 500 sales, every batch replayed, zero duplicates", async () => {
  const adapter = createMemoryAdapter({ paymentMethods: { 1: "cash" } });
  let clock = CLOCK;
  const service = createSyncService(adapter, { now: () => clock });

  await service.handshake(TENANT_ID, {
    terminal_id: TERMINAL,
    protocol_version: PROTOCOL_VERSION,
    schema_version: SCHEMA_VERSION,
  });

  const TOTAL = 500;
  const BATCH = 50;
  let seq = 0;
  for (let batchStart = 0; batchStart < TOTAL; batchStart += BATCH) {
    const operations = [];
    for (let i = 0; i < BATCH; i += 1) {
      seq += 1;
      operations.push(cashSale(seq));
    }
    // 24h simulated: each batch lands ~2.9 simulated minutes after the last
    clock += Math.floor((24 * 60 * 60 * 1000) / (TOTAL / BATCH));

    const first = await service.push(TENANT_ID, { terminal_id: TERMINAL, operations });
    assert.equal(first.accepted.length, BATCH, `batch ${batchStart}: all accepted`);
    assert.deepEqual(first.conflicts, [], `batch ${batchStart}: no conflicts`);

    // the terminal replays the same batch (timeout retry)
    const replay = await service.push(TENANT_ID, { terminal_id: TERMINAL, operations });
    assert.deepEqual(replay.accepted, [], `batch ${batchStart}: nothing new accepted on replay`);
    assert.equal(replay.replays.length, BATCH, `batch ${batchStart}: every op is a replay`);
    assert.deepEqual(replay.conflicts, [], `batch ${batchStart}: replays are not conflicts`);
  }

  assert.equal(adapter.state.orders.size, TOTAL, "exactly 500 orders exist — zero duplicates after 24h offline");
});

test("two terminals reserving number ranges get disjoint ranges", async () => {
  const adapter = createMemoryAdapter({ paymentMethods: { 1: "cash" } });
  const service = createSyncService(adapter, { now: () => CLOCK });

  const a = await service.reserveNumbers(TENANT_ID, {
    terminal_id: TERMINAL,
    series: "invoice",
    count: 50,
    reservation_id: "res-a",
  });
  const b = await service.reserveNumbers(TENANT_ID, {
    terminal_id: "terminal-soak-0002",
    series: "invoice",
    count: 50,
    reservation_id: "res-b",
  });

  assert.equal(a.count, 50);
  assert.equal(b.count, 50);
  assert.ok(
    a.end < b.start || b.end < a.start,
    `ranges disjoint (A ${a.start}-${a.end}, B ${b.start}-${b.end})`
  );
});
