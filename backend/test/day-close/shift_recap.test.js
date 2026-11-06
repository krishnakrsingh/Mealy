/**
 * Shift recap snapshot on close (3.6).
 *
 * `closeBusinessDayDB` is the Z-report: it aggregates the sales, the credit
 * notes, the payment mix and the cash session of the day and stores the whole
 * summary as a snapshot on the `business_days` row, so the report cannot be
 * produced twice with different numbers.
 *
 * The DB pool is stubbed with an in-memory store, so no MySQL is needed.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../../src/db/pool");
const dayclose = require("../../src/services/dayclose.service");

/* -------------------------------------------------------------------------- */
/* Stubbed pool                                                               */
/* -------------------------------------------------------------------------- */

function installStub() {
  const state = {
    businessDays: [],
    orderEvents: [],
    capturedSql: [],
    invoiceTotals: {
      invoice_count: 12,
      sub_total: 20000,
      tax_total: 3600,
      discount_total: 800,
      tip_total: 300,
      service_charge_total: 500,
      gross_total: 24400,
      paid_total: 24000,
    },
    creditTotals: { credit_note_count: 1, credit_total: -1500 },
    orderTotals: { order_count: 15 },
    paymentMix: [
      { method_type: "cash", gateway: null, payment_count: 8, total_amount: 1200, total_tip: 100 },
      { method_type: "card", gateway: null, payment_count: 4, total_amount: 22800, total_tip: 200 },
    ],
    discountTotals: { discount_count: 3, discount_total: 800 },
    voidTotals: { void_count: 1 },
    refundTotals: { refund_count: 1, refund_total: 400 },
    cashSession: {
      id: 3,
      username: "cashier",
      opened_at: "2026-10-22 09:00:00",
      closed_at: "2026-10-22 23:30:00",
      expected_amount: 1700,
      actual_amount: 1650,
      variance_amount: -50,
    },
  };

  const readOne = (sql) => {
    if (sql.includes("invoice_count") && sql.includes("is_credit_note = 0")) return [state.invoiceTotals];
    if (sql.includes("credit_note_count")) return [state.creditTotals];
    if (sql.includes("order_count") && sql.includes("FROM orders")) return [state.orderTotals];
    if (sql.includes("discount_count")) return [state.discountTotals];
    if (sql.includes("void_count")) return [state.voidTotals];
    if (sql.includes("refund_count")) return [state.refundTotals];
    if (sql.includes("FROM cash_sessions")) return [state.cashSession];
    return [];
  };

  pool.setPool({
    query: async (sql, params) => {
      state.capturedSql.push(sql);
      if (sql.includes("FROM payments p") && sql.includes("GROUP BY")) return state.paymentMix;
      return readOne(sql);
    },
    withTransaction: async (fn) => {
      const run = async (sql, params = []) => {
        if (sql.startsWith("UPDATE business_days")) {
          const row = state.businessDays.find((b) => b.id === params[3]);
          if (row) {
            row.status = "closed";
            row.summary = params[2];
            row.closed_by = params[0];
          }
          return { affectedRows: 1 };
        }
        if (sql.startsWith("INSERT INTO business_days")) {
          const row = {
            id: state.businessDays.length + 1,
            tenant_id: params[0],
            outlet_id: params[1],
            business_date: params[2],
            status: "closed",
            summary: params[5],
          };
          state.businessDays.push(row);
          return { insertId: row.id };
        }
        if (sql.startsWith("INSERT INTO order_events")) {
          const eventType = (sql.match(/'([a-z_.]+)'/) || [null, null])[1];
          state.orderEvents.push({ event_type: eventType, reason: params[2], after_data: params[3] });
          return { insertId: state.orderEvents.length };
        }
        if (sql.includes("FROM business_days")) {
          return state.businessDays.filter(
            (b) => b.tenant_id === params[0] && b.business_date === params[1]
          );
        }
        return [];
      };
      return fn({ query: async (sql, params) => [await run(sql, params)] });
    },
  });

  return state;
}

/* -------------------------------------------------------------------------- */
/* The Z-report snapshot                                                      */
/* -------------------------------------------------------------------------- */

test("closing the business day stores the recap snapshot with every headline field", async () => {
  const state = installStub();
  try {
    const { business_date, summary } = await dayclose.closeBusinessDayDB(1, {
      business_date: "2026-10-22",
      username: "owner",
    });

    assert.equal(business_date, "2026-10-22");
    assert.equal(summary.invoices.count, 12);
    assert.equal(summary.invoices.gross_total, 24400);
    assert.equal(summary.invoices.outstanding_total, 400);
    assert.equal(summary.orders.count, 15);
    assert.equal(summary.discounts.total, 800);
    assert.equal(summary.voids.count, 1);
    assert.equal(summary.refunds.total, 400);
    assert.equal(summary.payment_mix.length, 2);
    assert.equal(summary.payment_mix[0].method_type, "cash");
    assert.equal(summary.cash_session.id, 3);

    const row = state.businessDays.find((b) => b.business_date === "2026-10-22");
    assert.ok(row, "the business day row exists");
    assert.equal(row.status, "closed");
    assert.deepEqual(JSON.parse(row.summary), summary, "the stored snapshot matches the summary");
    assert.ok(state.orderEvents.some((e) => e.event_type === "business_day.closed"));
  } finally {
    pool.setPool(null);
  }
});

test("credit notes are reported separately from the sales of the day", async () => {
  const state = installStub();
  try {
    const { summary } = await dayclose.closeBusinessDayDB(1, { business_date: "2026-10-22" });

    assert.equal(summary.credits.count, 1);
    assert.equal(summary.credits.total, -1500);
    assert.equal(summary.invoices.gross_total, 24400, "credit notes are not part of gross sales");
    assert.equal(summary.invoices.count, 12, "credit notes are not counted as invoices");

    const invoiceSql = state.capturedSql.find(
      (sql) => sql.includes("invoice_count") && sql.includes("FROM invoices")
    );
    const creditSql = state.capturedSql.find((sql) => sql.includes("credit_note_count"));
    assert.match(invoiceSql, /is_credit_note = 0/, "sales exclude credit notes");
    assert.match(creditSql, /is_credit_note = 1/, "the credit query selects credit notes only");
  } finally {
    pool.setPool(null);
  }
});

test("an actual cash count adds the cash reconciliation to the recap", async () => {
  const state = installStub();
  try {
    const { summary } = await dayclose.closeBusinessDayDB(1, {
      business_date: "2026-10-22",
      actual_cash: 1150,
      variance_reason: "Drawer short after shift",
    });

    assert.ok(summary.cash_reconciliation, "the reconciliation is part of the snapshot");
    assert.equal(summary.cash_reconciliation.expected, 1200);
    assert.equal(summary.cash_reconciliation.actual, 1150);
    assert.equal(summary.cash_reconciliation.variance, -50);
    assert.equal(summary.cash_reconciliation.reason, "Drawer short after shift");
  } finally {
    pool.setPool(null);
  }
});

test("a closed business day cannot be closed twice", async () => {
  const state = installStub();
  try {
    await dayclose.closeBusinessDayDB(1, { business_date: "2026-10-22" });
    await assert.rejects(
      () => dayclose.closeBusinessDayDB(1, { business_date: "2026-10-22" }),
      (error) => error.status === 409 && error.code === "BUSINESS_DAY_ALREADY_CLOSED"
    );
  } finally {
    pool.setPool(null);
  }
});

test("the day summary is readable without closing the day", async () => {
  const state = installStub();
  try {
    const summary = await dayclose.getDaySummaryDB(1, {
      business_date: "2026-10-22",
      outlet_id: 2,
    });
    assert.equal(summary.business_date, "2026-10-22");
    assert.equal(summary.invoices.paid_total, 24000);
    assert.equal(summary.cash_session.variance_amount, -50);
  } finally {
    pool.setPool(null);
  }
});
