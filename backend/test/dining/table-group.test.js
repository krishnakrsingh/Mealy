/**
 * Table groups: join (7.3) and merge / split / transfer (1.16).
 *
 * The DB pool is stubbed with an in-memory store of tables, orders, order
 * items and order events, so the whole flow runs without MySQL.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../../src/db/pool");
const svc = require("../../src/services/table_group.service");

const OPEN = ["created", "confirmed", "in_preparation", "ready", "held"];

/* -------------------------------------------------------------------------- */
/* Pure planners                                                              */
/* -------------------------------------------------------------------------- */

test("planMerge keeps the primary table out of the absorbed list", () => {
  const plan = svc.planMerge({
    primaryTableId: 1,
    tables: [{ id: 1 }, { id: 2 }, { id: 3 }],
  });
  assert.deepEqual(plan, { primaryTableId: 1, absorbed: [2, 3] });
});

test("planSplit returns only the items that came from the target table", () => {
  const items = svc.planSplit({
    items: [
      { id: 10, from_table_id: 2 },
      { id: 11, from_table_id: 3 },
      { id: 12, from_table_id: 2 },
    ],
    tableId: 2,
  });
  assert.deepEqual(items, [10, 12]);
});

/* -------------------------------------------------------------------------- */
/* In-memory DB                                                               */
/* -------------------------------------------------------------------------- */

function installStub() {
  const state = {
    tables: [
      { id: 1, tenant_id: 1, table_title: "T1", status: "available", is_active: 1, merged_into_table_id: null },
      { id: 2, tenant_id: 1, table_title: "T2", status: "ordering", is_active: 1, merged_into_table_id: null },
      { id: 3, tenant_id: 1, table_title: "T3", status: "ordering", is_active: 1, merged_into_table_id: null },
    ],
    orders: [],
    items: [],
    events: [],
    groups: [],
    members: [],
    nextId: 100,
  };

  const idsIn = (params, from) => params.slice(from).map(Number);
  const findTable = (id) => state.tables.find((t) => t.id === Number(id));

  const run = async (sql, params = []) => {
    /* --- table_groups --- */
    if (sql.startsWith("INSERT INTO table_groups")) {
      const row = {
        id: state.nextId++,
        tenant_id: params[0],
        name: params[1],
        primary_table_id: params[2],
        is_active: 1,
        created_by: params[3],
      };
      state.groups.push(row);
      return { insertId: row.id };
    }
    if (sql.startsWith("INSERT INTO table_group_members")) {
      state.members.push({ table_group_id: params[0], table_id: params[1], tenant_id: params[2] });
      return { insertId: state.nextId++ };
    }
    if (sql.startsWith("DELETE FROM table_group_members")) {
      state.members = state.members.filter(
        (m) => !(m.tenant_id === params[0] && m.table_group_id === Number(params[1]))
      );
      return { affectedRows: state.members.length };
    }
    if (sql.startsWith("UPDATE table_groups SET is_active = 0")) {
      const group = state.groups.find((g) => g.id === Number(params[0]) && g.tenant_id === params[1]);
      if (group) group.is_active = 0;
      return { affectedRows: 1 };
    }
    if (sql.includes("FROM table_groups")) {
      return state.groups.filter((g) => g.tenant_id === params[0] && g.is_active === 1);
    }
    if (sql.includes("FROM table_group_members")) {
      return state.members
        .filter((m) => m.tenant_id === params[0])
        .map((m) => {
          const table = findTable(m.table_id) || {};
          return {
            table_group_id: m.table_group_id,
            table_id: m.table_id,
            table_title: table.table_title ?? null,
            status: table.status ?? null,
            seating_capacity: table.seating_capacity ?? null,
          };
        });
    }

    /* --- store_tables --- */
    if (sql.includes("store_tables")) {
      if (sql.includes("FROM store_tables") && sql.includes("id = ?") && sql.includes("LIMIT 1")) {
        /* splitTable lookup + table.service getTable (single table by id) */
        const table = findTable(params[0]);
        return table && table.tenant_id === params[1] ? [table] : [];
      }
      if (sql.includes("id, table_title FROM")) {
        /* mergeTables ownership check */
        const ids = idsIn(params, 1);
        return state.tables.filter((t) => t.tenant_id === params[0] && ids.includes(t.id));
      }
      if (sql.includes("SELECT id FROM store_tables")) {
        const ids = idsIn(params, 1);
        return state.tables.filter((t) => t.tenant_id === params[0] && ids.includes(t.id));
      }
      if (sql.startsWith("UPDATE store_tables") && sql.includes("merged_into_table_id = NULL")) {
        const table = findTable(params[0]);
        if (table) {
          table.merged_into_table_id = null;
          table.status = "ordering";
        }
        return { affectedRows: 1 };
      }
      if (sql.startsWith("UPDATE store_tables") && sql.includes("SET merged_into_table_id")) {
        const table = findTable(params[1]);
        if (table) {
          table.merged_into_table_id = params[0];
          table.status = "unavailable";
        }
        return { affectedRows: 1 };
      }
      if (sql.startsWith("UPDATE store_tables SET status")) {
        const table = findTable(params[1]);
        if (table) table.status = params[0];
        return { affectedRows: 1 };
      }
      return [];
    }

    /* --- orders --- */
    if (sql.startsWith("INSERT INTO orders")) {
      const row = {
        id: state.nextId++,
        tenant_id: params[1],
        table_id: params[0],
        status: "created",
        payment_status: "pending",
      };
      state.orders.push(row);
      return { insertId: row.id };
    }
    if (sql.startsWith("UPDATE orders") && sql.includes("'cancelled'")) {
      const order = state.orders.find((o) => o.id === Number(params[2]) && o.tenant_id === params[3]);
      if (order) order.status = "cancelled";
      return { affectedRows: 1 };
    }
    if (sql.startsWith("UPDATE orders SET table_id")) {
      const ids = idsIn(params, 2);
      state.orders.forEach((o) => {
        if (o.tenant_id === params[1] && ids.includes(o.id)) o.table_id = params[0];
      });
      return { affectedRows: ids.length };
    }
    if (sql.includes("FROM orders") && sql.includes("LIMIT 1")) {
      const open = state.orders.filter(
        (o) => o.tenant_id === params[0] && o.table_id === Number(params[1]) && OPEN.includes(o.status)
      );
      return open.slice(0, 1);
    }
    if (sql.includes("FROM orders")) {
      const open = state.orders.filter(
        (o) => o.tenant_id === params[0] && o.table_id === Number(params[1]) && OPEN.includes(o.status)
      );
      return open;
    }

    /* --- order_items --- */
    if (sql.startsWith("UPDATE order_items SET order_id")) {
      const ids = idsIn(params, 2);
      state.items.forEach((item) => {
        if (item.tenant_id === params[1] && ids.includes(item.id)) item.order_id = params[0];
      });
      return { affectedRows: ids.length };
    }
    if (sql.includes("FROM order_items")) {
      const ids = sql.includes("id IN (") ? idsIn(params, 1) : null;
      return state.items.filter((item) => {
        if (item.tenant_id !== params[0]) return false;
        if (sql.includes("order_id = ?") && item.order_id !== Number(params[1])) return false;
        if (sql.includes("status <> 'cancelled'") && item.status === "cancelled") return false;
        if (ids && !ids.includes(item.id)) return false;
        return true;
      });
    }

    /* --- order_events + audit --- */
    if (sql.startsWith("INSERT INTO order_events")) {
      state.events.push({
        tenant_id: params[0],
        order_id: params[1],
        event_type: params[2],
        after_data: params[6] ? JSON.parse(params[6]) : null,
      });
      return { insertId: state.nextId++ };
    }
    if (sql.includes("FROM order_events")) {
      return state.events
        .filter((e) => e.tenant_id === params[0] && e.event_type === "table.merged")
        .slice()
        .reverse()
        .map((e) => ({ id: e.order_id, order_id: e.order_id, after_data: JSON.stringify(e.after_data) }));
    }
    if (sql.includes("FROM audit_logs")) return [];
    return [];
  };

  pool.setPool({
    query: async (sql, params) => run(sql, params),
    withTransaction: async (fn) =>
      fn({ query: async (sql, params) => [await run(sql, params)] }),
  });

  return state;
}

/* -------------------------------------------------------------------------- */
/* Join / dissolve (7.3)                                                      */
/* -------------------------------------------------------------------------- */

test("joining tables creates a group with the primary table inside it", async () => {
  const state = installStub();
  try {
    const group = await svc.createGroup(1, {
      name: "Big family",
      table_ids: [2, 1, 3],
      primary_table_id: 1,
      created_by: "waiter",
    });

    assert.equal(group.name, "Big family");
    assert.equal(group.primary_table_id, 1);
    assert.deepEqual(group.tables.map((t) => t.table_id).sort(), [1, 2, 3]);
    assert.equal(group.tables.find((t) => t.table_id === 1).table_title, "T1");
    assert.equal(state.groups.length, 1);
  } finally {
    pool.setPool(null);
  }
});

test("a group needs at least two tables", async () => {
  installStub();
  try {
    await assert.rejects(
      () => svc.createGroup(1, { table_ids: [1] }),
      (error) => error.status === 400 && error.code === "TABLE_GROUP_TOO_SMALL"
    );
  } finally {
    pool.setPool(null);
  }
});

test("every grouped table must belong to the tenant", async () => {
  installStub();
  try {
    await assert.rejects(
      () => svc.createGroup(1, { table_ids: [1, 999] }),
      (error) => error.code === "TABLE_NOT_FOUND"
    );
  } finally {
    pool.setPool(null);
  }
});

test("the primary table must be part of the group", async () => {
  installStub();
  try {
    await assert.rejects(
      () => svc.createGroup(1, { table_ids: [1, 2], primary_table_id: 3 }),
      (error) => error.code === "PRIMARY_TABLE_NOT_IN_GROUP"
    );
  } finally {
    pool.setPool(null);
  }
});

test("dissolving a group hides it from the active list", async () => {
  installStub();
  try {
    const group = await svc.createGroup(1, { table_ids: [1, 2] });
    const dissolved = await svc.dissolveGroup(1, group.id);
    assert.equal(dissolved.is_active, 0);
    assert.deepEqual(await svc.listGroups(1), []);
  } finally {
    pool.setPool(null);
  }
});

/* -------------------------------------------------------------------------- */
/* Merge (1.16)                                                               */
/* -------------------------------------------------------------------------- */

test("merging moves the items of the open orders onto the primary table", async () => {
  const state = installStub();
  try {
    const sourceOrder = {
      id: state.nextId++,
      tenant_id: 1,
      table_id: 2,
      status: "created",
      payment_status: "pending",
    };
    state.orders.push(sourceOrder);
    state.items.push(
      { id: 1, tenant_id: 1, order_id: sourceOrder.id, status: "placed", quantity: 2, price: 100 },
      { id: 2, tenant_id: 1, order_id: sourceOrder.id, status: "placed", quantity: 1, price: 250 }
    );

    const result = await svc.mergeTables(1, {
      primary_table_id: 1,
      table_ids: [1, 2],
      actor: "waiter",
      reason: "Guests sat together",
    });

    assert.equal(result.primary_table_id, 1);
    assert.deepEqual(result.absorbed, [2]);
    assert.equal(result.moved_items, 2);

    /* the source order is cancelled, the items live on the primary order */
    const source = state.orders.find((o) => o.id === sourceOrder.id);
    assert.equal(source.status, "cancelled");
    const targetOrderId = result.order_id;
    assert.ok(state.items.every((item) => item.order_id === targetOrderId));

    /* the audit trail explains the move */
    const merged = state.events.filter((e) => e.event_type === "table.merged");
    assert.ok(merged.length >= 2, "one event per source order plus the summary event");

    /* the absorbed table is flagged as merged */
    assert.equal(state.tables.find((t) => t.id === 2).merged_into_table_id, 1);
    assert.equal(state.tables.find((t) => t.id === 2).status, "unavailable");
  } finally {
    pool.setPool(null);
  }
});

test("merging creates an order on the primary table when it has none", async () => {
  const state = installStub();
  try {
    const result = await svc.mergeTables(1, { primary_table_id: 1, table_ids: [1, 3] });
    assert.equal(result.moved_items, 0);
    assert.ok(state.orders.some((o) => o.table_id === 1 && OPEN.includes(o.status)));
  } finally {
    pool.setPool(null);
  }
});

test("a merge without anything to absorb is rejected", async () => {
  installStub();
  try {
    await assert.rejects(
      () => svc.mergeTables(1, { primary_table_id: 1, table_ids: [1] }),
      (error) => error.code === "NOTHING_TO_MERGE"
    );
  } finally {
    pool.setPool(null);
  }
});

test("merging a table of another tenant is a clean 404", async () => {
  installStub();
  try {
    await assert.rejects(
      () => svc.mergeTables(1, { primary_table_id: 1, table_ids: [1, 44] }),
      (error) => error.status === 404
    );
  } finally {
    pool.setPool(null);
  }
});

/* -------------------------------------------------------------------------- */
/* Split (1.16)                                                               */
/* -------------------------------------------------------------------------- */

test("splitting a table whose merge moved nothing is rejected", async () => {
  const state = installStub();
  try {
    await svc.mergeTables(1, { primary_table_id: 1, table_ids: [1, 2] });
    await assert.rejects(
      () => svc.splitTable(1, { table_id: 2, actor: "waiter" }),
      (error) => error.code === "NOTHING_TO_SPLIT",
      "no items were moved during the merge, so there is nothing to split off"
    );
  } finally {
    pool.setPool(null);
  }
});

test("splitting a table whose items were merged restores them to their own order", async () => {
  const state = installStub();
  try {
    const sourceOrder = {
      id: state.nextId++,
      tenant_id: 1,
      table_id: 2,
      status: "created",
      payment_status: "pending",
    };
    state.orders.push(sourceOrder);
    state.items.push({ id: 5, tenant_id: 1, order_id: sourceOrder.id, status: "placed", quantity: 1, price: 100 });

    await svc.mergeTables(1, { primary_table_id: 1, table_ids: [1, 2] });
    const result = await svc.splitTable(1, { table_id: 2 });

    assert.equal(result.moved_items, 1);
    const newOrder = state.orders.find((o) => o.id === result.order_id);
    assert.equal(newOrder.table_id, 2);
    assert.equal(state.items.find((i) => i.id === 5).order_id, result.order_id);

    /* the table is usable again on its own */
    assert.equal(state.tables.find((t) => t.id === 2).merged_into_table_id, null);
    assert.equal(state.tables.find((t) => t.id === 2).status, "ordering");
  } finally {
    pool.setPool(null);
  }
});

test("splitting a table without merged items is rejected", async () => {
  installStub();
  try {
    await assert.rejects(
      () => svc.splitTable(1, { table_id: 3 }),
      (error) => error.code === "NOTHING_TO_SPLIT"
    );
  } finally {
    pool.setPool(null);
  }
});

/* -------------------------------------------------------------------------- */
/* Transfer (1.16)                                                            */
/* -------------------------------------------------------------------------- */

test("transferring moves the open orders to the target table", async () => {
  const state = installStub();
  try {
    state.orders.push(
      { id: 201, tenant_id: 1, table_id: 2, status: "created", payment_status: "pending" },
      { id: 202, tenant_id: 1, table_id: 2, status: "ready", payment_status: "pending" }
    );

    const result = await svc.transferOrders(1, { from_table_id: 2, to_table_id: 3 });

    assert.deepEqual(result.orders, [201, 202]);
    assert.equal(state.orders.find((o) => o.id === 201).table_id, 3);
    assert.equal(state.orders.find((o) => o.id === 202).table_id, 3);
    assert.equal(
      state.events.filter((e) => e.event_type === "table.transferred").length,
      2,
      "every moved order leaves an event"
    );
  } finally {
    pool.setPool(null);
  }
});

test("only the requested orders are transferred", async () => {
  const state = installStub();
  try {
    state.orders.push(
      { id: 201, tenant_id: 1, table_id: 2, status: "created", payment_status: "pending" },
      { id: 202, tenant_id: 1, table_id: 2, status: "ready", payment_status: "pending" }
    );
    const result = await svc.transferOrders(1, { from_table_id: 2, to_table_id: 3, order_ids: [202] });
    assert.deepEqual(result.orders, [202]);
    assert.equal(state.orders.find((o) => o.id === 201).table_id, 2);
  } finally {
    pool.setPool(null);
  }
});

test("transferring between the same table is rejected", async () => {
  installStub();
  try {
    await assert.rejects(
      () => svc.transferOrders(1, { from_table_id: 2, to_table_id: 2 }),
      (error) => error.code === "SAME_TABLE"
    );
  } finally {
    pool.setPool(null);
  }
});

test("transferring without an open order is rejected", async () => {
  installStub();
  try {
    await assert.rejects(
      () => svc.transferOrders(1, { from_table_id: 2, to_table_id: 3 }),
      (error) => error.code === "NOTHING_TO_TRANSFER"
    );
  } finally {
    pool.setPool(null);
  }
});
