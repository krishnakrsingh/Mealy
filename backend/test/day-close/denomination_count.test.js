/**
 * Denomination-wise cash count at close (3.3).
 *
 * A cash session carries one `cash_session_balances` row per denomination
 * (per payment method). At close, the counted amount of every row is stored
 * next to the expected amount and the per-row variance, and the recap
 * snapshot keeps the expected-by-method and the grand totals.
 *
 * The DB pool is stubbed with an in-memory store, so no MySQL is needed.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../../src/db/pool");
const cash = require("../../src/services/cashsession.service");

/* -------------------------------------------------------------------------- */
/* Stubbed pool                                                               */
/* -------------------------------------------------------------------------- */

function installStub() {
  const state = { sessions: [], balances: [], movements: [], payments: [], nextId: 1 };
  const byId = (id) => state.sessions.find((s) => s.id === id);

  const run = async (sql, params = []) => {
    if (sql.startsWith("INSERT INTO cash_sessions")) {
      const id = state.nextId++;
      state.sessions.push({
        id,
        tenant_id: params[0],
        outlet_id: params[1],
        username: params[3],
        opening_float: Number(params[4]) || 0,
        status: "open",
        recap: null,
        expected_amount: null,
        actual_amount: null,
        variance_amount: null,
        variance_reason: null,
      });
      return { insertId: id };
    }
    if (sql.startsWith("INSERT INTO cash_session_balances")) {
      const row = {
        id: state.nextId++,
        cash_session_id: params[0],
        tenant_id: params[5],
        payment_method_id: params[1],
        method_title: params[2],
        opening_amount: Number(params[3]) || 0,
        expected_amount: Number(params[4]) || 0,
        actual_amount: null,
        variance_amount: null,
      };
      state.balances.push(row);
      return { insertId: row.id };
    }
    if (sql.startsWith("INSERT INTO cash_session_movements")) {
      state.movements.push({
        cash_session_id: params[0],
        tenant_id: params[1],
        movement_type: params[2],
        amount: Number(params[3]) || 0,
      });
      return { insertId: state.nextId++ };
    }
    if (sql.startsWith("UPDATE cash_session_balances SET")) {
      const balance = state.balances.find((b) => b.id === params[3] && b.tenant_id === params[4]);
      if (balance) {
        balance.expected_amount = params[0];
        balance.actual_amount = params[1];
        balance.variance_amount = params[2];
      }
      return { affectedRows: 1 };
    }
    if (sql.startsWith("UPDATE cash_sessions")) {
      const session = byId(params[7]);
      if (session) {
        session.expected_amount = params[0];
        session.actual_amount = params[1];
        session.variance_amount = params[2];
        session.variance_reason = params[3];
        session.recap = params[4];
        session.closed_by = params[5];
        session.status = "closed";
      }
      return { affectedRows: 1 };
    }
    if (sql.includes("FROM payments") && sql.includes("GROUP BY method_type")) {
      const sessionId = params[1];
      const rows = state.payments.filter(
        (p) => p.cash_session_id === sessionId && p.tenant_id === params[0]
      );
      const totals = {};
      rows.forEach((p) => {
        totals[p.method_type] = (totals[p.method_type] || 0) + Number(p.amount || 0);
      });
      return Object.entries(totals).map(([method_type, total]) => ({ method_type, total }));
    }
    if (sql.includes("FROM cash_session_movements") && sql.includes("GROUP BY")) {
      const sessionId = params[0];
      const rows = state.movements.filter((m) => m.cash_session_id === sessionId);
      const totals = {};
      rows.forEach((m) => {
        totals[m.movement_type] = (totals[m.movement_type] || 0) + m.amount;
      });
      return Object.entries(totals).map(([movement_type, total]) => ({ movement_type, total }));
    }
    if (sql.includes("FROM cash_session_balances")) {
      const sessionId = sql.includes("cash_session_id = ?") ? params[0] : null;
      return state.balances.filter(
        (b) =>
          b.tenant_id === (sessionId === null ? params[0] : params[1]) &&
          (sessionId === null || b.cash_session_id === sessionId)
      );
    }
    if (sql.includes("FROM cash_sessions")) {
      const tenantId = sql.includes("AND tenant_id = ?") ? params[1] : params[0];
      let rows = state.sessions.filter((s) => s.tenant_id === tenantId);
      if (sql.includes("status = 'open'")) rows = rows.filter((s) => s.status === "open");
      if (sql.includes("id = ?") && !sql.includes("status = 'open'")) {
        rows = rows.filter((s) => s.id === Number(params[0]));
      }
      return rows;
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

async function openFixture(state) {
  return cash.openCashSessionDB(1, {
    outlet_id: 2,
    opening_float: 500,
    username: "cashier",
    balances: [
      { payment_method_id: null, method_title: "Cash", opening_amount: 500 },
      { payment_method_id: 7, method_title: "Card", opening_amount: 0 },
    ],
  });
}

function addPayments(state, sessionId) {
  state.payments.push(
    {
      id: state.nextId++,
      tenant_id: 1,
      cash_session_id: sessionId,
      method_type: "cash",
      amount: 1200,
      status: "captured",
    },
    {
      id: state.nextId++,
      tenant_id: 1,
      cash_session_id: sessionId,
      method_type: "card",
      amount: 300,
      status: "captured",
    }
  );
}

/* -------------------------------------------------------------------------- */
/* The counted drawer                                                         */
/* -------------------------------------------------------------------------- */

test("the close records the counted amount and the variance of every denomination", async () => {
  const state = installStub();
  try {
    const session = await openFixture(state);
    addPayments(state, session.id);

    const { session: closedRows, recap } = await cash.closeCashSessionDB(1, session.id, {
      actual_amount: 1930,
      username: "cashier",
      balances: [
        { payment_method_id: null, actual_amount: 1650 },
        { payment_method_id: 7, actual_amount: 280 },
      ],
    });

    const cashBalance = state.balances.find((b) => b.payment_method_id === null);
    const cardBalance = state.balances.find((b) => b.payment_method_id === 7);

    assert.equal(Number(cashBalance.expected_amount), 500);
    assert.equal(Number(cashBalance.actual_amount), 1650);
    assert.equal(Number(cashBalance.variance_amount), 1150);

    assert.equal(Number(cardBalance.expected_amount), 0);
    assert.equal(Number(cardBalance.actual_amount), 280);
    assert.equal(Number(cardBalance.variance_amount), 280);

    assert.equal(Number(closedRows[0].actual_amount), 1930);
    assert.equal(Number(closedRows[0].variance_amount), -70);
    void recap;
  } finally {
    pool.setPool(null);
  }
});

test("a denomination that was not counted keeps a null count and a null variance", async () => {
  const state = installStub();
  try {
    const session = await openFixture(state);
    addPayments(state, session.id);

    await cash.closeCashSessionDB(1, session.id, {
      actual_amount: 500,
      username: "cashier",
      balances: [{ payment_method_id: null, actual_amount: 500 }],
    });

    const cardBalance = state.balances.find((b) => b.payment_method_id === 7);
    assert.equal(cardBalance.actual_amount, null);
    assert.equal(cardBalance.variance_amount, null);
  } finally {
    pool.setPool(null);
  }
});

test("the recap snapshot keeps the expected amounts per method and the totals", async () => {
  const state = installStub();
  try {
    const session = await openFixture(state);
    addPayments(state, session.id);

    const { recap } = await cash.closeCashSessionDB(1, session.id, {
      actual_amount: 1930,
      username: "cashier",
      balances: [{ payment_method_id: null, actual_amount: 1650 }],
    });

    assert.equal(recap.opening_float, 500);
    assert.equal(recap.cash_in, 0);
    assert.equal(recap.cash_out, 0);
    assert.equal(recap.expected_by_method.cash, 1200);
    assert.equal(recap.expected_by_method.card, 300);
    assert.equal(recap.total_expected, 2000);
    assert.equal(recap.total_actual, 1930);
    assert.equal(recap.variance, -70);

    const stored = JSON.parse(state.sessions.find((s) => s.id === session.id).recap);
    assert.deepEqual(stored, recap, "the recap stored on the session matches");
  } finally {
    pool.setPool(null);
  }
});

test("cash in and cash out movements feed the expected drawer", async () => {
  const state = installStub();
  try {
    const session = await openFixture(state);
    state.movements.push(
      { cash_session_id: session.id, tenant_id: 1, movement_type: "in", amount: 200 },
      { cash_session_id: session.id, tenant_id: 1, movement_type: "out", amount: 100 }
    );

    const { recap } = await cash.closeCashSessionDB(1, session.id, {
      actual_amount: 600,
      username: "cashier",
      balances: [],
    });

    assert.equal(recap.cash_in, 200);
    assert.equal(recap.cash_out, 100);
    assert.equal(recap.total_expected, 600);
    assert.equal(recap.variance, 0);
  } finally {
    pool.setPool(null);
  }
});
