/**
 * Refund with approval workflow (9.6).
 *
 * Workflow: requested -> approved -> completed (or rejected / failed).
 * A refund that was only requested or approved never moves money.
 *
 * The DB pool is stubbed with an in-memory store, so no MySQL is needed.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../../src/db/pool");
const refund = require("../../src/services/refund.service");
const { PAYMENT_STATUS } = require("../../src/services/payment_provider.service");

/* -------------------------------------------------------------------------- */
/* Statuses                                                                   */
/* -------------------------------------------------------------------------- */

test("the documented refund statuses are the implemented ones", () => {
  assert.deepEqual([...refund.REFUND_STATUSES].sort(), [
    "approved",
    "completed",
    "failed",
    "processing",
    "rejected",
    "requested",
  ]);
});

/* -------------------------------------------------------------------------- */
/* Stubbed pool                                                               */
/* -------------------------------------------------------------------------- */

function installStub() {
  const state = { payments: [], refunds: [], events: [], nextId: 1 };

  const run = async (sql, params = []) => {
    if (sql.startsWith("INSERT INTO payment_refunds")) {
      const row = {
        id: state.nextId++,
        payment_id: params[0],
        tenant_id: params[1],
        amount: params[2],
        reason: params[3],
        status: "requested",
        requested_by: params[4],
        gateway_refund_id: params[5] || null,
        approved_by: null,
        refunded_amount: null,
      };
      state.refunds.push(row);
      return { insertId: row.id };
    }
    if (sql.startsWith("UPDATE payment_refunds SET status = 'approved'")) {
      const row = state.refunds.find((r) => r.id === params[1] && r.tenant_id === params[2]);
      if (row) {
        row.status = "approved";
        row.approved_by = params[0];
      }
      return { affectedRows: 1 };
    }
    if (sql.startsWith("UPDATE payment_refunds SET status = 'rejected'")) {
      const row = state.refunds.find((r) => r.id === params[2] && r.tenant_id === params[3]);
      if (row) {
        row.status = "rejected";
        row.reason = params[0] || row.reason;
        row.approved_by = params[1];
      }
      return { affectedRows: 1 };
    }
    if (sql.startsWith("UPDATE payment_refunds SET status = 'failed'")) {
      const row = state.refunds.find((r) => r.id === params[1] && r.tenant_id === params[2]);
      if (row) row.status = "failed";
      return { affectedRows: 1 };
    }
    if (sql.startsWith("UPDATE payment_refunds") && sql.includes("'completed'")) {
      const row = state.refunds.find((r) => r.id === params[1] && r.tenant_id === params[2]);
      if (row) {
        row.status = "completed";
        row.gateway_refund_id = params[0] || row.gateway_refund_id;
      }
      return { affectedRows: 1 };
    }
    if (sql.startsWith("UPDATE payments SET")) {
      const payment = state.payments.find((p) => p.id === params[2] && p.tenant_id === params[3]);
      if (payment) {
        payment.refunded_amount = params[0];
        payment.status = params[1];
      }
      return { affectedRows: 1 };
    }
    if (sql.startsWith("INSERT INTO order_events")) {
      state.events.push({
        event_type: (sql.match(/'(refund\.requested|payment\.refunded)'/) || [null, null])[1],
        actor: params[4],
        reason: params[5],
      });
      return { insertId: state.nextId++ };
    }
    if (sql.includes("FROM payment_refunds") && sql.includes("gateway_refund_id = ?")) {
      const row = state.refunds.find(
        (r) => r.tenant_id === params[0] && r.gateway_refund_id === params[1]
      );
      return row ? [row] : [];
    }
    if (sql.includes("FROM payment_refunds") && sql.includes("r.id = ?")) {
      const row = state.refunds.find((r) => r.id === Number(params[0]) && r.tenant_id === params[1]);
      return row ? [row] : [];
    }
    if (sql.includes("FROM payment_refunds")) {
      return state.refunds.filter((r) => r.id === Number(params[0]) && r.tenant_id === params[1]);
    }
    if (sql.includes("FROM payments")) {
      const payment = state.payments.find(
        (p) => p.id === Number(params[0]) && p.tenant_id === params[1]
      );
      return payment ? [payment] : [];
    }
    return [];
  };

  pool.setPool({
    query: async (sql, params) => run(sql, params),
    withTransaction: async (fn) =>
      fn({ query: async (sql, params) => [await run(sql, params)] }),
  });

  return state;
}

function addPayment(state, overrides = {}) {
  const payment = {
    id: state.nextId++,
    tenant_id: 1,
    amount: 1000,
    refunded_amount: 0,
    status: PAYMENT_STATUS.CAPTURED,
    gateway: null,
    method_type: "cash",
    invoice_id: null,
    order_id: 55,
    ...overrides,
  };
  state.payments.push(payment);
  return payment;
}

/* -------------------------------------------------------------------------- */
/* Request                                                                    */
/* -------------------------------------------------------------------------- */

test("a captured payment can be refunded: the refund starts as 'requested'", async () => {
  const state = installStub();
  try {
    const payment = addPayment(state);
    const { refund: row, idempotent } = await refund.requestRefundDB(1, payment.id, {
      amount_minor: 40000,
      reason: "Guest changed their mind",
      username: "cashier",
    });

    assert.equal(idempotent, false);
    assert.equal(row.status, "requested");
    assert.equal(Number(row.amount), 400);
    assert.equal(state.events[0].event_type, "refund.requested");
  } finally {
    pool.setPool(null);
  }
});

test("the full amount is refunded when no amount is given", async () => {
  const state = installStub();
  try {
    const payment = addPayment(state);
    const { refund: row } = await refund.requestRefundDB(1, payment.id, {});
    assert.equal(Number(row.amount), 1000);
  } finally {
    pool.setPool(null);
  }
});

test("a failed payment cannot be refunded", async () => {
  const state = installStub();
  try {
    const payment = addPayment(state, { status: PAYMENT_STATUS.FAILED });
    await assert.rejects(
      () => refund.requestRefundDB(1, payment.id, {}),
      (error) => error.status === 409 && error.code === "PAYMENT_NOT_REFUNDABLE"
    );
  } finally {
    pool.setPool(null);
  }
});

test("a refund can never exceed what is still refundable", async () => {
  const state = installStub();
  try {
    const payment = addPayment(state, { refunded_amount: 600 });
    await assert.rejects(
      () => refund.requestRefundDB(1, payment.id, { amount_minor: 50000 }),
      (error) => error.status === 400 && error.code === "REFUND_EXCEEDS_PAYMENT"
    );
  } finally {
    pool.setPool(null);
  }
});

test("the same client request id is idempotent", async () => {
  const state = installStub();
  try {
    const payment = addPayment(state);
    const first = await refund.requestRefundDB(1, payment.id, {
      amount_minor: 25000,
      client_request_id: "pos-refund-17",
    });
    const second = await refund.requestRefundDB(1, payment.id, {
      amount_minor: 25000,
      client_request_id: "pos-refund-17",
    });
    assert.equal(first.idempotent, false);
    assert.equal(second.idempotent, true);
    assert.equal(second.refund.id, first.refund.id);
    assert.equal(state.refunds.length, 1, "no duplicate refund row was created");
  } finally {
    pool.setPool(null);
  }
});

/* -------------------------------------------------------------------------- */
/* Approve / reject                                                           */
/* -------------------------------------------------------------------------- */

test("an approver moves the refund from requested to approved", async () => {
  const state = installStub();
  try {
    const payment = addPayment(state);
    const { refund: row } = await refund.requestRefundDB(1, payment.id, {});
    const approved = await refund.approveRefundDB(1, row.id, { username: "manager" });
    assert.equal(approved[0].status, "approved");
    assert.equal(approved[0].approved_by, "manager");
  } finally {
    pool.setPool(null);
  }
});

test("an already handled refund cannot be approved again", async () => {
  const state = installStub();
  try {
    const payment = addPayment(state);
    const { refund: row } = await refund.requestRefundDB(1, payment.id, {});
    await refund.approveRefundDB(1, row.id, { username: "manager" });
    await assert.rejects(
      () => refund.approveRefundDB(1, row.id, { username: "manager" }),
      (error) => error.status === 409 && error.code === "REFUND_NOT_PENDING"
    );
  } finally {
    pool.setPool(null);
  }
});

test("a manager may reject a requested or approved refund", async () => {
  const state = installStub();
  try {
    const payment = addPayment(state);
    const { refund: row } = await refund.requestRefundDB(1, payment.id, {});
    const rejected = await refund.rejectRefundDB(1, row.id, {
      reason: "No proof of purchase",
      username: "manager",
    });
    assert.equal(rejected[0].status, "rejected");

    await assert.rejects(
      () => refund.approveRefundDB(1, row.id, { username: "manager" }),
      (error) => error.code === "REFUND_NOT_PENDING"
    );
  } finally {
    pool.setPool(null);
  }
});

/* -------------------------------------------------------------------------- */
/* Complete                                                                   */
/* -------------------------------------------------------------------------- */

test("a refund must be approved before any money moves", async () => {
  const state = installStub();
  try {
    const payment = addPayment(state);
    const { refund: row } = await refund.requestRefundDB(1, payment.id, {});
    await assert.rejects(
      () => refund.completeRefundDB(1, row.id, { username: "cashier" }),
      (error) => error.status === 409 && error.code === "REFUND_NOT_APPROVED"
    );
    assert.equal(Number(payment.refunded_amount), 0, "no money moved");
  } finally {
    pool.setPool(null);
  }
});

test("completing an approved refund moves the money back", async () => {
  const state = installStub();
  try {
    const payment = addPayment(state);
    const { refund: row } = await refund.requestRefundDB(1, payment.id, { amount_minor: 40000 });
    await refund.approveRefundDB(1, row.id, { username: "manager" });
    const result = await refund.completeRefundDB(1, row.id, { username: "cashier" });

    assert.equal(result.refund[0].status, "completed");
    assert.equal(Number(result.payment.refunded_amount), 400);
    assert.equal(result.payment.status, "partially_refunded");
    assert.ok(state.events.some((e) => e.event_type === "payment.refunded"));
  } finally {
    pool.setPool(null);
  }
});

test("a fully refunded payment is marked refunded", async () => {
  const state = installStub();
  try {
    const payment = addPayment(state);
    const { refund: row } = await refund.requestRefundDB(1, payment.id, {});
    await refund.approveRefundDB(1, row.id, { username: "manager" });
    const result = await refund.completeRefundDB(1, row.id, { username: "cashier" });
    assert.equal(result.payment.status, "refunded");
    assert.equal(Number(result.payment.refunded_amount), 1000);
  } finally {
    pool.setPool(null);
  }
});

test("completing a completed refund is idempotent", async () => {
  const state = installStub();
  try {
    const payment = addPayment(state);
    const { refund: row } = await refund.requestRefundDB(1, payment.id, {});
    await refund.approveRefundDB(1, row.id, { username: "manager" });
    const first = await refund.completeRefundDB(1, row.id, { username: "cashier" });
    const second = await refund.completeRefundDB(1, row.id, { username: "cashier" });

    assert.equal(first.idempotent, false);
    assert.equal(second.idempotent, true);
    assert.equal(state.events.filter((e) => e.event_type === "payment.refunded").length, 1);
  } finally {
    pool.setPool(null);
  }
});
