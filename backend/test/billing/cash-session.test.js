/**
 * Cash session close: variance reason + over/short posting (3.8).
 *
 * The whole open -> close cycle runs against a stubbed pool, so no MySQL is
 * needed. The drawer math is the feature: expected per payment method,
 * counted actuals, the over/short variance and its reason.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../../src/db/pool");
const cash = require("../../src/services/cashsession.service");

/**
 * A tiny in-memory drawer. Returns rows from `query` and `[rows]` from
 * `conn.query` (the mysql2 driver shape).
 */
function installStub() {
  const state = {
    sessions: [],
    balances: [],
    movements: [],
    payments: [],
    nextId: 1,
  };

  const byId = (id) => state.sessions.find((s) => s.id === id);

  const run = async (sql, params = []) => {
    if (sql.startsWith("INSERT INTO cash_sessions")) {
      const id = state.nextId++;
      state.sessions.push({
        id,
        tenant_id: params[0],
        outlet_id: params[1],
        shift_id: params[2],
        username: params[3],
        opening_float: Number(params[4]) || 0,
        status: "open",
        notes: params[6],
      });
      return { insertId: id };
    }
    if (sql.startsWith("INSERT INTO cash_session_balances")) {
      state.balances.push({
        id: state.nextId++,
        cash_session_id: params[0],
        tenant_id: params[5],
        payment_method_id: params[1],
        method_title: params[2],
        opening_amount: Number(params[3]) || 0,
        expected_amount: Number(params[4]) || 0,
        actual_amount: null,
        variance_amount: null,
      });
      return { insertId: state.nextId - 1 };
    }
    if (sql.startsWith("INSERT INTO cash_session_movements")) {
      const movement = {
        id: state.nextId++,
        cash_session_id: params[0],
        tenant_id: params[1],
        movement_type: params[2],
        amount: Number(params[3]) || 0,
        reason: params[4],
        created_by: params[5],
      };
      state.movements.push(movement);
      return { insertId: movement.id };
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
    if (sql.includes("FROM cash_sessions")) {
      const tenantId = sql.includes("AND tenant_id = ?") ? params[1] : params[0];
      let rows = state.sessions.filter((s) => s.tenant_id === tenantId);
      if (sql.includes("status = 'open'")) rows = rows.filter((s) => s.status === "open");
      if (sql.includes("id = ?") && !sql.includes("status = 'open'")) {
        rows = rows.filter((s) => s.id === Number(params[0]));
      }
      return rows;
    }
    if (sql.includes("FROM cash_session_balances")) {
      const sessionId = sql.includes("cash_session_id = ?") ? params[0] : null;
      return state.balances.filter(
        (b) => b.tenant_id === (sessionId === null ? params[0] : params[1]) &&
          (sessionId === null || b.cash_session_id === sessionId)
      );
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
    if (sql.includes("FROM cash_session_movements")) {
      return state.movements.filter((m) => m.cash_session_id === params[0] && m.tenant_id === params[1]);
    }
    if (sql.includes("FROM payments") && sql.includes("GROUP BY method_type")) {
      const sessionId = params[1];
      const rows = state.payments.filter(
        (p) => p.cash_session_id === sessionId && p.tenant_id === params[0]
      );
      const totals = {};
      rows.forEach((p) => {
        totals[p.method_type] = (totals[p.method_type] || 0) + p.amount;
      });
      return Object.entries(totals).map(([method_type, total]) => ({ method_type, total }));
    }
    if (sql.includes("SELECT * FROM cash_session_movements WHERE id")) {
      const movement = state.movements.find((m) => m.id === params[0] && m.tenant_id === params[1]);
      return movement ? [movement] : [];
    }
    if (sql.includes("SELECT * FROM cash_sessions WHERE id")) {
      const session = byId(params[0]);
      return session ? [session] : [];
    }
    return [];
  };

  pool.setPool({
    query: async (sql, params) => run(sql, params),
    withTransaction: async (fn) => fn({ query: async (sql, params) => [await run(sql, params)] }),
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
    ],
  });
}

test("opening a session stores the float and the per method balances", async () => {
  const state = installStub();
  try {
    const session = await openFixture(state);
    assert.equal(session.status, "open");
    assert.equal(Number(session.opening_float), 500);
    assert.equal(state.balances.length, 1);
    assert.equal(state.balances[0].expected_amount, 500);
  } finally {
    pool.setPool(null);
  }
});

test("a second open session for the same cashier is a conflict", async () => {
  const state = installStub();
  try {
    await openFixture(state);
    await assert.rejects(
      () => cash.openCashSessionDB(1, { opening_float: 100, username: "cashier" }),
      (error) => error.status === 409 && error.code === "CASH_SESSION_ALREADY_OPEN"
    );
  } finally {
    pool.setPool(null);
  }
});

test("a short drawer records a negative variance and the reason", async () => {
  const state = installStub();
  try {
    const session = await openFixture(state);
    state.payments.push(
      { tenant_id: 1, cash_session_id: session.id, method_type: "cash", amount: 1200, status: "captured" },
      { tenant_id: 1, cash_session_id: session.id, method_type: "card", amount: 800, status: "captured" }
    );
    await cash.addCashMovementDB(1, session.id, { movement_type: "in", amount: 100, reason: "change top-up", username: "cashier" });
    await cash.addCashMovementDB(1, session.id, { movement_type: "out", amount: 200, reason: "paid the milkman", username: "cashier" });

    const { session: closedRows, recap } = await cash.closeCashSessionDB(1, session.id, {
      actual_amount: 2350,
      variance_reason: "Drawer short after shift",
      username: "owner",
      balances: [
        { payment_method_id: null, actual_amount: 1550 },
        { payment_method_id: 7, actual_amount: 800 },
      ],
    });

    /* expected: 500 float + 100 in - 200 out + 1200 cash + 800 card = 2400 */
    assert.equal(recap.total_expected, 2400);
    assert.equal(recap.variance, -50, "the drawer is 50 short");
    assert.equal(recap.expected_by_method.cash, 1200);
    assert.equal(recap.expected_by_method.card, 800);

    assert.equal(closedRows[0].status, "closed");
    assert.equal(Number(closedRows[0].variance_amount), -50);
    assert.equal(closedRows[0].variance_reason, "Drawer short after shift");

    const parsed = JSON.parse(closedRows[0].recap);
    assert.equal(parsed.variance, -50);
    assert.equal(parsed.variance_reason, undefined, "the reason lives in its own column");
  } finally {
    pool.setPool(null);
  }
});

test("an over drawer records a positive variance", async () => {
  const state = installStub();
  try {
    const session = await openFixture(state);
    const { session: closedRows, recap } = await cash.closeCashSessionDB(1, session.id, {
      actual_amount: 560,
      variance_reason: "Extra cash found in drawer",
      username: "owner",
    });

    assert.equal(recap.total_expected, 500);
    assert.equal(recap.variance, 60);
    assert.equal(Number(closedRows[0].variance_amount), 60);
  } finally {
    pool.setPool(null);
  }
});

test("an exact count has a zero variance and no reason needed", async () => {
  const state = installStub();
  try {
    const session = await openFixture(state);
    state.payments.push(
      { tenant_id: 1, cash_session_id: session.id, method_type: "cash", amount: 700, status: "captured" }
    );
    const { recap } = await cash.closeCashSessionDB(1, session.id, {
      actual_amount: 1200,
      username: "cashier",
    });
    assert.equal(recap.variance, 0);
  } finally {
    pool.setPool(null);
  }
});

test("closing twice is a conflict", async () => {
  const state = installStub();
  try {
    const session = await openFixture(state);
    await cash.closeCashSessionDB(1, session.id, { actual_amount: 500, username: "owner" });
    await assert.rejects(
      () => cash.closeCashSessionDB(1, session.id, { actual_amount: 500 }),
      (error) => error.status === 409 && error.code === "CASH_SESSION_CLOSED"
    );
  } finally {
    pool.setPool(null);
  }
});

test("cash movements must be a positive 'in' or 'out'", async () => {
  const state = installStub();
  try {
    const session = await openFixture(state);
    await assert.rejects(
      () => cash.addCashMovementDB(1, session.id, { movement_type: "in", amount: 0 }),
      (error) => error.status === 400 && error.code === "VALIDATION_ERROR"
    );
    await assert.rejects(
      () => cash.addCashMovementDB(1, session.id, { movement_type: "sideways", amount: 10 }),
      (error) => error.code === "VALIDATION_ERROR"
    );
  } finally {
    pool.setPool(null);
  }
});
