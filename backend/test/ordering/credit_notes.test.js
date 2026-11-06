/**
 * Credit notes (1.13).
 *
 * A completed refund issues a credit note: an invoice with
 * `is_credit_note = 1`, negative totals and a link back to the parent
 * invoice. A credit note is money moving OUT, so it can never be split and
 * never carry a tip, and completing a refund twice must not issue two of them.
 *
 * The DB pool is stubbed with an in-memory store, so no MySQL is needed.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../../src/db/pool");
const refund = require("../../src/services/refund.service");
const split = require("../../src/services/split.service");
const tips = require("../../src/services/tip.service");
const { toMajor } = require("../../src/utils/money");

/* -------------------------------------------------------------------------- */
/* Stubbed pool                                                               */
/* -------------------------------------------------------------------------- */

function installStub() {
  const state = {
    payments: [],
    refunds: [],
    invoices: [],
    orderEvents: [],
    sequence: 0,
    nextId: 1,
  };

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
      };
      state.refunds.push(row);
      return { insertId: row.id };
    }
    if (sql.startsWith("UPDATE payment_refunds SET status = 'approved'")) {
      const row = state.refunds.find((r) => r.id === params[1] && r.tenant_id === params[2]);
      if (row) row.status = "approved";
      return { affectedRows: 1 };
    }
    if (sql.startsWith("UPDATE payment_refunds") && sql.includes("'completed'")) {
      const row = state.refunds.find((r) => r.id === params[1] && r.tenant_id === params[2]);
      if (row) row.status = "completed";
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
    if (sql.startsWith("UPDATE invoices SET")) {
      const invoice = state.invoices.find((i) => i.id === params[2] && i.tenant_id === params[3]);
      if (invoice) {
        invoice.paid_amount = params[0];
        invoice.status = params[1];
      }
      return { affectedRows: 1 };
    }
    if (sql.startsWith("INSERT INTO invoices")) {
      const row = {
        id: params[0],
        sub_total: params[1],
        tax_total: params[2],
        service_charge_total: params[3],
        total: params[4],
        tenant_id: params[5],
        payment_type_id: params[6],
        created_by: params[7],
        outlet_id: params[8],
        discount_total: params[9],
        tip_total: params[10],
        rounding_amount: params[11],
        business_date: params[12],
        status: "open",
        paid_amount: 0,
        parent_invoice_id: params[13],
        notes: params[14],
        bill_number: params[15],
        is_credit_note: 1,
      };
      state.invoices.push(row);
      return { insertId: row.id };
    }
    if (sql.startsWith("INSERT INTO order_events")) {
      const eventType = (sql.match(/'([a-z_.]+)'/) || [null, null])[1];
      state.orderEvents.push({ event_type: eventType, after_data: params[5] });
      return { insertId: state.nextId++ };
    }
    if (sql.startsWith("INSERT INTO invoice_sequences")) {
      state.sequence = params[1];
      return { affectedRows: 1 };
    }

    /* reads */
    if (sql.includes("SELECT * FROM payment_refunds") && sql.includes("gateway_refund_id = ?")) {
      const row = state.refunds.find(
        (r) => r.tenant_id === params[0] && r.gateway_refund_id === params[1]
      );
      return row ? [row] : [];
    }
    if (sql.includes("FROM payment_refunds") && sql.includes("id = ?")) {
      const row = state.refunds.find((r) => r.id === Number(params[0]) && r.tenant_id === params[1]);
      return row ? [row] : [];
    }
    if (sql.includes("FROM payments") && sql.includes("SUM(amount)") && sql.includes("invoice_id")) {
      const paid = state.payments
        .filter(
          (p) =>
            p.invoice_id === params[0] &&
            p.tenant_id === params[1] &&
            ["captured", "settled", "authorized"].includes(p.status)
        )
        .reduce((acc, p) => acc + Number(p.amount || 0), 0);
      return [{ paid }];
    }
    if (sql.includes("SELECT * FROM payments WHERE id")) {
      const payment = state.payments.find(
        (p) => p.id === Number(params[0]) && p.tenant_id === params[1]
      );
      return payment ? [payment] : [];
    }
    if (sql.includes("SELECT sequence_no FROM invoice_sequences")) {
      return [{ sequence_no: state.sequence }];
    }
    if (sql.includes("MAX(id)") && sql.includes("FROM invoices")) {
      const maxId = state.invoices
        .filter((i) => i.tenant_id === params[0])
        .reduce((acc, i) => Math.max(acc, Number(i.id) || 0), 0);
      return [{ max_id: maxId }];
    }
    if (sql.includes("SELECT * FROM invoices WHERE id")) {
      const invoice = state.invoices.find(
        (i) => i.id === Number(params[0]) && i.tenant_id === params[1]
      );
      return invoice ? [invoice] : [];
    }
    if (sql.includes("FROM order_items")) {
      return [];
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

function addFixture(state, overrides = {}) {
  const invoice = {
    id: state.nextId++,
    tenant_id: 1,
    outlet_id: 2,
    business_date: "2026-10-22",
    total: 1000,
    sub_total: 900,
    status: "paid",
    paid_amount: 1000,
    payment_type_id: 4,
    bill_number: "INV-1001",
    is_credit_note: 0,
    parent_invoice_id: null,
    ...overrides,
  };
  state.invoices.push(invoice);

  const payment = {
    id: state.nextId++,
    tenant_id: 1,
    amount: 1000,
    refunded_amount: 0,
    status: "captured",
    gateway: null,
    method_type: "cash",
    invoice_id: invoice.id,
    order_id: 77,
    ...overrides.payment,
  };
  state.payments.push(payment);

  return { invoice, payment };
}

/* -------------------------------------------------------------------------- */
/* Credit note issuance                                                       */
/* -------------------------------------------------------------------------- */

test("a completed refund of an invoice issues a credit note", async () => {
  const state = installStub();
  try {
    const { payment } = addFixture(state);
    const { refund: row } = await refund.requestRefundDB(1, payment.id, {
      amount_minor: 40000,
      reason: "Guest returned the dish",
    });
    await refund.approveRefundDB(1, row.id, { username: "manager" });
    const result = await refund.completeRefundDB(1, row.id, { username: "cashier" });

    assert.equal(result.refund[0].status, "completed");

    const creditNote = state.invoices.find((i) => i.parent_invoice_id === result.payment.invoice_id);
    assert.ok(creditNote, "a credit note invoice was created");
    assert.equal(creditNote.is_credit_note, 1);
    assert.equal(Number(creditNote.sub_total), -toMajor(40000), "the credit total is negative");
    assert.equal(Number(creditNote.total), -toMajor(40000));
    assert.equal(creditNote.status, "open");
    assert.match(creditNote.bill_number, /CN/);
    assert.match(creditNote.notes, /Credit note/);
    assert.ok(state.orderEvents.some((e) => e.event_type === "payment.refunded"));
  } finally {
    pool.setPool(null);
  }
});

test("completing the same refund twice never issues a second credit note", async () => {
  const state = installStub();
  try {
    const { payment } = addFixture(state);
    const { refund: row } = await refund.requestRefundDB(1, payment.id, { amount_minor: 40000 });
    await refund.approveRefundDB(1, row.id, { username: "manager" });
    const first = await refund.completeRefundDB(1, row.id, { username: "cashier" });
    const second = await refund.completeRefundDB(1, row.id, { username: "cashier" });

    assert.equal(second.idempotent, true);
    const creditNotes = state.invoices.filter((i) => i.parent_invoice_id === first.payment.invoice_id);
    assert.equal(creditNotes.length, 1, "exactly one credit note exists");
  } finally {
    pool.setPool(null);
  }
});

test("the refunded invoice is marked refunded and holds no paid amount", async () => {
  const state = installStub();
  try {
    const { invoice, payment } = addFixture(state);
    const { refund: row } = await refund.requestRefundDB(1, payment.id, {});
    await refund.approveRefundDB(1, row.id, { username: "manager" });
    await refund.completeRefundDB(1, row.id, { username: "cashier" });

    assert.equal(invoice.status, "refunded");
    assert.equal(Number(invoice.paid_amount), 0);
    assert.equal(payment.status, "refunded");
    assert.equal(Number(payment.refunded_amount), 1000);
  } finally {
    pool.setPool(null);
  }
});

/* -------------------------------------------------------------------------- */
/* A credit note is money moving OUT                                          */
/* -------------------------------------------------------------------------- */

test("a credit note cannot be split", async () => {
  const state = installStub();
  try {
    const { invoice } = addFixture(state);
    const creditNoteId = state.nextId++;
    state.invoices.push({
      id: creditNoteId,
      tenant_id: 1,
      total: -400,
      sub_total: -400,
      is_credit_note: 1,
      split_group_id: null,
    });

    await assert.rejects(
      () => split.createSplitInvoices(1, creditNoteId, "equal"),
      (error) => error.status === 400 && error.code === "INVOICE_NOT_CREDIT_NOTE"
    );
    void invoice;
  } finally {
    pool.setPool(null);
  }
});

test("a credit note cannot carry a tip", async () => {
  const state = installStub();
  try {
    const creditNoteId = state.nextId++;
    state.invoices.push({
      id: creditNoteId,
      tenant_id: 1,
      total: -400,
      tip_total: 0,
      is_credit_note: 1,
    });

    await assert.rejects(
      () => tips.addTipDB(1, creditNoteId, { type: "amount", value: 5000 }),
      (error) => error.status === 400 && error.code === "INVOICE_NOT_CREDIT_NOTE"
    );
  } finally {
    pool.setPool(null);
  }
});
