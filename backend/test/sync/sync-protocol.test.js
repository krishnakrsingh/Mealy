/**
 * The terminal sync protocol.
 *
 * These tests run the protocol against an in-memory adapter, so they cover
 * the guarantees the protocol makes without needing a database:
 *
 *   - an offline cash sale that is replayed produces exactly one order;
 *   - a card payment is refused offline;
 *   - a replayed client_request_id does not duplicate the order;
 *   - a non-owner terminal cannot mutate an order it does not own.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { createMemoryAdapter } = require("./_memory-adapter");
const {
  createSyncService,
  OPERATION_TYPES,
  CONFLICT_CODES,
  PROTOCOL_VERSION,
  SCHEMA_VERSION,
} = require("../../src/services/sync.service");

const TENANT_ID = 7;
const TERMINAL_A = "terminal-a-0001";
const TERMINAL_B = "terminal-b-0002";
const CLOCK = 1700000000000;

/**
 * A service over a fresh in-memory adapter.
 * @param {object} [options]
 */
function build(options = {}) {
  const adapter = createMemoryAdapter({
    paymentMethods: { 1: "cash", 2: "card", 3: "upi" },
    ...options,
  });
  let clock = CLOCK;
  const service = createSyncService(adapter, { now: () => clock });
  return {
    adapter,
    service,
    advance(ms) {
      clock += ms;
    },
  };
}

/**
 * A cash sale operation.
 * @param {string} operationId
 * @param {object} [overrides]
 */
function cashSale(operationId, overrides = {}) {
  return {
    operation_id: operationId,
    operation_type: OPERATION_TYPES.CREATE_ORDER,
    sequence: 1,
    offline: true,
    payload: {
      client_request_id: operationId,
      checkout: {
        cart: [{ id: 10, quantity: 2, price: 150 }],
        payments: [
          {
            payment_method_id: 1,
            method_type: "cash",
            amount_minor: 300,
          },
        ],
        totals: { total_minor: 300 },
      },
    },
    ...overrides,
  };
}

/* -------------------------------------------------------------------------- */

test("the handshake negotiates the protocol and registers the terminal", async () => {
  const { service, adapter } = build();

  const result = await service.handshake(TENANT_ID, {
    terminal_id: TERMINAL_A,
    protocol_version: PROTOCOL_VERSION,
    schema_version: SCHEMA_VERSION,
    last_cursor: 12,
  });

  assert.equal(result.protocol_version, PROTOCOL_VERSION);
  assert.equal(result.schema_version, SCHEMA_VERSION);
  assert.equal(result.terminal.terminal_id, TERMINAL_A);
  assert.ok(adapter.state.terminals.has(TERMINAL_A));
  assert.equal(result.capabilities.offline_cash_only, true);
  assert.deepEqual(result.capabilities.allowed_method_types, ["cash"]);
});

test("the handshake refuses a protocol version the server does not speak", async () => {
  const { service } = build();

  await assert.rejects(
    () =>
      service.handshake(TENANT_ID, {
        terminal_id: TERMINAL_A,
        protocol_version: 99,
        schema_version: SCHEMA_VERSION,
      }),
    (error) => {
      assert.equal(error.status, 426);
      assert.equal(error.code, "SYNC_PROTOCOL_UNSUPPORTED");
      return true;
    }
  );
});

test("an offline cash sale that is replayed produces exactly one order", async () => {
  const { service, adapter } = build();

  const first = await service.push(TENANT_ID, {
    terminal_id: TERMINAL_A,
    operations: [cashSale("sale-0001")],
  });

  assert.deepEqual(first.accepted, ["sale-0001"]);
  assert.deepEqual(first.conflicts, []);
  assert.equal(adapter.state.orders.size, 1, "exactly one order exists");

  const orderId = [...adapter.state.orders.keys()][0];

  /* the very same operation is pushed again (a timeout made the terminal
   * believe the first push failed) */
  const replay = await service.push(TENANT_ID, {
    terminal_id: TERMINAL_A,
    operations: [cashSale("sale-0001")],
  });

  assert.deepEqual(replay.accepted, []);
  assert.deepEqual(replay.replays, ["sale-0001"]);
  assert.deepEqual(replay.conflicts, []);
  assert.equal(adapter.state.orders.size, 1, "the replay did not create a second order");
});

test("a replayed client_request_id does not duplicate the order", async () => {
  const { service, adapter } = build();

  await service.push(TENANT_ID, {
    terminal_id: TERMINAL_A,
    operations: [cashSale("sale-0001")],
  });
  assert.equal(adapter.state.orders.size, 1);

  /* a different operation id, but the same client_request_id: the server
   * still recognises the sale and does not write a second order */
  const again = await service.push(TENANT_ID, {
    terminal_id: TERMINAL_A,
    operations: [
      cashSale("sale-0002", {
        payload: {
          client_request_id: "sale-0001",
          checkout: {
            cart: [{ id: 10, quantity: 2, price: 150 }],
            payments: [{ payment_method_id: 1, method_type: "cash", amount_minor: 300 }],
            totals: { total_minor: 300 },
          },
        },
      }),
    ],
  });

  assert.deepEqual(again.conflicts, []);
  assert.equal(adapter.state.orders.size, 1, "the sale was not duplicated");
});

test("a card payment is refused offline", async () => {
  const { service, adapter } = build();

  const result = await service.push(TENANT_ID, {
    terminal_id: TERMINAL_A,
    operations: [
      cashSale("sale-card", {
        payload: {
          client_request_id: "sale-card",
          checkout: {
            cart: [{ id: 10, quantity: 1, price: 150 }],
            payments: [{ payment_method_id: 2, method_type: "card", amount_minor: 150 }],
            totals: { total_minor: 150 },
          },
        },
      }),
    ],
  });

  assert.deepEqual(result.accepted, []);
  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0].code, CONFLICT_CODES.OFFLINE_NON_CASH_PAYMENT);
  assert.equal(adapter.state.orders.size, 0, "no order was created for the refused sale");
});

test("a card payment without an explicit method is still refused offline", async () => {
  const { service, adapter } = build();

  const result = await service.push(TENANT_ID, {
    terminal_id: TERMINAL_A,
    operations: [
      cashSale("sale-card-2", {
        payload: {
          client_request_id: "sale-card-2",
          checkout: {
            cart: [{ id: 10, quantity: 1, price: 150 }],
            payments: [{ payment_method_id: 2, amount_minor: 150 }],
            totals: { total_minor: 150 },
          },
        },
      }),
    ],
  });

  assert.equal(result.conflicts[0].code, CONFLICT_CODES.OFFLINE_NON_CASH_PAYMENT);
  assert.equal(adapter.state.orders.size, 0);
});

test("the same card payment is refused even when the terminal claims to be online (offline flag is server-derived)", async () => {
  const { service, adapter } = build();

  const result = await service.push(TENANT_ID, {
    terminal_id: TERMINAL_A,
    operations: [
      cashSale("sale-card-online", {
        offline: false,
        payload: {
          client_request_id: "sale-card-online",
          checkout: {
            cart: [{ id: 10, quantity: 1, price: 150 }],
            payments: [{ payment_method_id: 2, method_type: "card", amount_minor: 150 }],
            totals: { total_minor: 150 },
          },
        },
      }),
    ],
  });

  // Sync push is offline-origin by definition: the server derives
  // offline=true and ignores the client's offline:false, so a card
  // payment is still refused (online card sales use the POS API).
  assert.deepEqual(result.accepted, []);
  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0].code, CONFLICT_CODES.OFFLINE_NON_CASH_PAYMENT);
  assert.equal(adapter.state.orders.size, 0);
});

test("a non-owner terminal cannot mutate an order it does not own", async () => {
  const { service, adapter } = build();

  const created = await service.push(TENANT_ID, {
    terminal_id: TERMINAL_A,
    operations: [cashSale("sale-0001")],
  });
  assert.deepEqual(created.conflicts, []);

  const orderId = [...adapter.state.orders.keys()][0];

  /* terminal B tries to move the order along */
  const blocked = await service.push(TENANT_ID, {
    terminal_id: TERMINAL_B,
    operations: [
      {
        operation_id: "op-b-1",
        operation_type: OPERATION_TYPES.SET_ORDER_STATUS,
        aggregate_id: String(orderId),
        payload: { order_id: orderId, status: "confirmed" },
      },
    ],
  });

  assert.deepEqual(blocked.accepted, []);
  assert.equal(blocked.conflicts.length, 1);
  assert.equal(blocked.conflicts[0].code, CONFLICT_CODES.NOT_OWNER);
  assert.equal(blocked.conflicts[0].details.owner_terminal_id, TERMINAL_A);
  assert.equal(adapter.state.orders.get(orderId).status, "created", "the order did not change");
});

test("a terminal may steal an order it does not own when it forces it", async () => {
  const { service, adapter } = build();

  await service.push(TENANT_ID, {
    terminal_id: TERMINAL_A,
    operations: [cashSale("sale-0001")],
  });
  const orderId = [...adapter.state.orders.keys()][0];

  /* without force the live owner keeps the order */
  const refused = await service.push(TENANT_ID, {
    terminal_id: TERMINAL_B,
    operations: [
      {
        operation_id: "op-steal-1",
        operation_type: OPERATION_TYPES.STEAL_ORDER,
        aggregate_id: String(orderId),
        payload: { order_id: orderId },
      },
    ],
  });
  assert.equal(refused.conflicts[0].code, CONFLICT_CODES.OWNER_FRESH);

  /* with force the takeover succeeds and B owns the order */
  const forced = await service.push(TENANT_ID, {
    terminal_id: TERMINAL_B,
    operations: [
      {
        operation_id: "op-steal-2",
        operation_type: OPERATION_TYPES.STEAL_ORDER,
        aggregate_id: String(orderId),
        payload: { order_id: orderId, force: true },
      },
    ],
  });
  assert.deepEqual(forced.conflicts, []);
  assert.equal(adapter.state.locks.get(orderId).terminal_id, TERMINAL_B);

  /* and B may now change the order */
  const change = await service.push(TENANT_ID, {
    terminal_id: TERMINAL_B,
    operations: [
      {
        operation_id: "op-b-2",
        operation_type: OPERATION_TYPES.SET_ORDER_STATUS,
        aggregate_id: String(orderId),
        payload: { order_id: orderId, status: "confirmed" },
      },
    ],
  });
  assert.deepEqual(change.conflicts, []);
  assert.equal(adapter.state.orders.get(orderId).status, "confirmed");
});

test("the order of a terminal that went silent is taken over", async () => {
  const { service, adapter, advance } = build();

  await service.push(TENANT_ID, {
    terminal_id: TERMINAL_A,
    operations: [cashSale("sale-0001")],
  });
  const orderId = [...adapter.state.orders.keys()][0];

  /* A stops talking for more than the stale window */
  advance(60_000);

  const result = await service.push(TENANT_ID, {
    terminal_id: TERMINAL_B,
    operations: [
      {
        operation_id: "op-b-1",
        operation_type: OPERATION_TYPES.SET_ORDER_STATUS,
        aggregate_id: String(orderId),
        payload: { order_id: orderId, status: "confirmed" },
      },
    ],
  });

  assert.deepEqual(result.conflicts, []);
  assert.equal(adapter.state.orders.get(orderId).status, "confirmed");
  assert.equal(adapter.state.locks.get(orderId).terminal_id, TERMINAL_B);
});

test("an operation that was recorded with a different payload is refused", async () => {
  const { service, adapter } = build();

  await service.push(TENANT_ID, {
    terminal_id: TERMINAL_A,
    operations: [cashSale("sale-0001")],
  });

  const rewritten = await service.push(TENANT_ID, {
    terminal_id: TERMINAL_A,
    operations: [
      cashSale("sale-0001", {
        payload: {
          client_request_id: "sale-0001",
          checkout: {
            cart: [{ id: 10, quantity: 99, price: 150 }],
            payments: [{ payment_method_id: 1, method_type: "cash", amount_minor: 14850 }],
            totals: { total_minor: 14850 },
          },
        },
      }),
    ],
  });

  assert.deepEqual(rewritten.accepted, []);
  assert.equal(rewritten.conflicts[0].code, CONFLICT_CODES.FINANCIAL_OPERATION_IMMUTABLE);
  assert.equal(adapter.state.orders.size, 1);
});

test("a settled order may not be voided", async () => {
  const { service, adapter } = build();

  await service.push(TENANT_ID, {
    terminal_id: TERMINAL_A,
    operations: [cashSale("sale-0001")],
  });
  const orderId = [...adapter.state.orders.keys()][0];

  /* the money is captured */
  await service.push(TENANT_ID, {
    terminal_id: TERMINAL_A,
    operations: [
      {
        operation_id: "pay-1",
        operation_type: OPERATION_TYPES.CAPTURE_PAYMENT,
        aggregate_id: String(orderId),
        offline: true,
        payload: {
          order_id: orderId,
          invoice_id: adapter.state.orders.get(orderId).invoice_id,
          payment_method_id: 1,
          method_type: "cash",
          amount_minor: 300,
        },
      },
    ],
  });

  const voided = await service.push(TENANT_ID, {
    terminal_id: TERMINAL_A,
    operations: [
      {
        operation_id: "void-1",
        operation_type: OPERATION_TYPES.VOID_ORDER,
        aggregate_id: String(orderId),
        payload: { order_id: orderId, reason_id: 1 },
      },
    ],
  });

  assert.equal(voided.conflicts[0].code, CONFLICT_CODES.FINANCIAL_OPERATION_IMMUTABLE);
  assert.equal(adapter.state.orders.get(orderId).status, "created");
});

test("a stale expected version is reported as a version conflict", async () => {
  const { service, adapter } = build();

  await service.push(TENANT_ID, {
    terminal_id: TERMINAL_A,
    operations: [cashSale("sale-0001")],
  });
  const orderId = [...adapter.state.orders.keys()][0];

  const result = await service.push(TENANT_ID, {
    terminal_id: TERMINAL_A,
    operations: [
      {
        operation_id: "op-1",
        operation_type: OPERATION_TYPES.SET_ORDER_STATUS,
        aggregate_id: String(orderId),
        expected_version: 0,
        payload: { order_id: orderId, status: "confirmed" },
      },
    ],
  });

  assert.equal(result.conflicts[0].code, CONFLICT_CODES.VERSION_CONFLICT);
  assert.ok(result.conflicts[0].details.server_version > 0);
});

test("the outbox is applied in order and a sequence gap is refused", async () => {
  const { service } = build();

  await service.push(TENANT_ID, {
    terminal_id: TERMINAL_A,
    operations: [cashSale("sale-0001")],
  });

  const result = await service.push(TENANT_ID, {
    terminal_id: TERMINAL_A,
    operations: [
      {
        operation_id: "op-a",
        operation_type: OPERATION_TYPES.SET_ORDER_STATUS,
        sequence: 5,
        payload: { order_id: 1, status: "confirmed" },
      },
      {
        operation_id: "op-b",
        operation_type: OPERATION_TYPES.SET_ORDER_STATUS,
        sequence: 5,
        payload: { order_id: 1, status: "ready" },
      },
    ],
  });

  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0].code, CONFLICT_CODES.SEQUENCE_GAP);
});

test("the reserved number ranges of two terminals never overlap", async () => {
  const { service } = build();

  const first = await service.reserveNumbers(TENANT_ID, {
    terminal_id: TERMINAL_A,
    series: "invoice",
    count: 50,
    reservation_id: "res-a-1",
    scope_id: "2026-10-22",
  });
  const second = await service.reserveNumbers(TENANT_ID, {
    terminal_id: TERMINAL_B,
    series: "invoice",
    count: 50,
    reservation_id: "res-b-1",
    scope_id: "2026-10-22",
  });

  assert.equal(first.start, 1);
  assert.equal(first.end, 50);
  assert.equal(second.start, 51);
  assert.equal(second.end, 100);
  assert.ok(first.end < second.start);
});

test("a reservation is idempotent", async () => {
  const { service } = build();

  const first = await service.reserveNumbers(TENANT_ID, {
    terminal_id: TERMINAL_A,
    series: "invoice",
    count: 10,
    reservation_id: "res-a-1",
  });
  const replay = await service.reserveNumbers(TENANT_ID, {
    terminal_id: TERMINAL_A,
    series: "invoice",
    count: 10,
    reservation_id: "res-a-1",
  });

  assert.equal(replay.replayed, true);
  assert.equal(replay.start, first.start);
  assert.equal(replay.end, first.end);
});

test("the snapshot pages the master data a terminal needs", async () => {
  const { service } = build({
    snapshot: {
      categories: [
        { id: 1, title: "Starters" },
        { id: 2, title: "Mains" },
      ],
      menu_items: [{ id: 10, title: "Paneer Tikka", price: 150 }],
    },
  });

  const page = await service.snapshot(TENANT_ID, {
    terminal_id: TERMINAL_A,
    limit: 2,
    tables: ["categories", "menu_items"],
  });

  assert.equal(page.page.table, "categories");
  assert.equal(page.page.records.length, 2);
  assert.equal(page.complete, false);
  assert.ok(page.resume_token);

  const next = await service.snapshot(TENANT_ID, {
    terminal_id: TERMINAL_A,
    limit: 2,
    resume_token: page.resume_token,
  });
  assert.equal(next.page.table, "menu_items");
  assert.equal(next.complete, true);
  assert.equal(next.resume_token, null);
});

test("a terminal pulls the changes it has not seen yet", async () => {
  const { service, adapter } = build();

  await service.push(TENANT_ID, {
    terminal_id: TERMINAL_A,
    operations: [cashSale("sale-0001")],
  });

  const first = await service.pull(TENANT_ID, { terminal_id: TERMINAL_A });
  assert.equal(first.events.length, 1);
  assert.equal(first.events[0].entity_type, "order");
  assert.ok(first.cursor > 0);

  const second = await service.pull(TENANT_ID, {
    terminal_id: TERMINAL_A,
    cursor: first.cursor,
  });
  assert.equal(second.events.length, 0);
  assert.equal(second.cursor, first.cursor);
  assert.equal(adapter.state.terminals.get(TERMINAL_A).last_cursor, first.cursor);
});

test("a split tender may capture the money in several parts", async () => {
  const { service, adapter } = build();

  await service.push(TENANT_ID, {
    terminal_id: TERMINAL_A,
    operations: [cashSale("sale-0001")],
  });
  const orderId = [...adapter.state.orders.keys()][0];
  const invoiceId = adapter.state.orders.get(orderId).invoice_id;

  const first = await service.push(TENANT_ID, {
    terminal_id: TERMINAL_A,
    operations: [
      {
        operation_id: "pay-1",
        operation_type: OPERATION_TYPES.CAPTURE_PAYMENT,
        aggregate_id: String(orderId),
        offline: true,
        payload: {
          order_id: orderId,
          invoice_id: invoiceId,
          payment_method_id: 1,
          method_type: "cash",
          amount_minor: 100,
        },
      },
    ],
  });
  assert.deepEqual(first.conflicts, []);

  const second = await service.push(TENANT_ID, {
    terminal_id: TERMINAL_A,
    operations: [
      {
        operation_id: "pay-2",
        operation_type: OPERATION_TYPES.CAPTURE_PAYMENT,
        aggregate_id: String(orderId),
        offline: true,
        payload: {
          order_id: orderId,
          invoice_id: invoiceId,
          payment_method_id: 1,
          method_type: "cash",
          amount_minor: 200,
        },
      },
    ],
  });
  assert.deepEqual(second.conflicts, []);
  assert.equal(adapter.state.payments.length, 2);

  /* the invoice is settled now: a third payment is refused */
  const third = await service.push(TENANT_ID, {
    terminal_id: TERMINAL_A,
    operations: [
      {
        operation_id: "pay-3",
        operation_type: OPERATION_TYPES.CAPTURE_PAYMENT,
        aggregate_id: String(orderId),
        offline: true,
        payload: {
          order_id: orderId,
          invoice_id: invoiceId,
          payment_method_id: 1,
          method_type: "cash",
          amount_minor: 100,
        },
      },
    ],
  });
  assert.equal(third.conflicts[0].code, CONFLICT_CODES.FINANCIAL_OPERATION_IMMUTABLE);
});

test("one refused operation does not fail the whole batch", async () => {
  const { service, adapter } = build();

  const result = await service.push(TENANT_ID, {
    terminal_id: TERMINAL_A,
    operations: [
      {
        operation_id: "op-missing",
        operation_type: OPERATION_TYPES.SET_ORDER_STATUS,
        aggregate_id: "4242",
        payload: { order_id: 4242, status: "confirmed" },
      },
      cashSale("sale-0001"),
    ],
  });

  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0].code, CONFLICT_CODES.ORDER_NOT_FOUND);
  assert.deepEqual(result.accepted, ["sale-0001"]);
  assert.equal(adapter.state.orders.size, 1);
});

test("the status of a terminal reports the open conflicts", async () => {
  const { service } = build();

  await service.push(TENANT_ID, {
    terminal_id: TERMINAL_A,
    operations: [cashSale("sale-0001")],
  });
  const orderId = 1;

  await service.push(TENANT_ID, {
    terminal_id: TERMINAL_B,
    operations: [
      {
        operation_id: "op-b-1",
        operation_type: OPERATION_TYPES.SET_ORDER_STATUS,
        aggregate_id: String(orderId),
        payload: { order_id: orderId, status: "confirmed" },
      },
    ],
  });

  const status = await service.status(TENANT_ID, { terminal_id: TERMINAL_A });
  assert.equal(status.open_conflicts, 1);
  assert.equal(status.conflicts[0].code, CONFLICT_CODES.NOT_OWNER);
});
