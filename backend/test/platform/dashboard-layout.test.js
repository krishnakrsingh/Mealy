/**
 * Per-user dashboard layouts (backlog 16.15).
 *
 * The persistence tests run against an in-memory pool stub, so no MySQL is
 * needed. The scoping assertions prove every statement filters on both the
 * tenant and the user.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../../src/db/pool");
const layouts = require("../../src/services/dashboard_layout.service");

/* -------------------------------------------------------------------------- */
/* The catalogue and the default layout                                        */
/* -------------------------------------------------------------------------- */

test("the default layout contains every catalogue widget, visible and ordered", () => {
  const layout = layouts.defaultLayout();
  assert.equal(layout.widgets.length, layouts.WIDGET_CATALOG.length);
  assert.deepEqual(
    layout.widgets.map((w) => w.id),
    layouts.WIDGET_CATALOG.map((w) => w.id)
  );
  assert.ok(layout.widgets.every((w) => w.hidden === false));
  assert.ok(layout.widgets.every((w) => layouts.SIZES.has(w.size)));
});

test("every catalogue widget id is unique", () => {
  const ids = layouts.WIDGET_CATALOG.map((w) => w.id);
  assert.equal(new Set(ids).size, ids.length);
});

/* -------------------------------------------------------------------------- */
/* Normalisation / validation                                                  */
/* -------------------------------------------------------------------------- */

test("a layout round trips through normalisation", () => {
  const canonical = layouts.normalizeLayout({
    widgets: [
      { id: "sales_summary", size: "xl", hidden: false },
      { id: "top_items", size: "sm", hidden: true },
    ],
  });
  assert.deepEqual(canonical, {
    widgets: [
      { id: "sales_summary", size: "xl", hidden: false },
      { id: "top_items", size: "sm", hidden: true },
    ],
  });
});

test("missing size and hidden default sanely", () => {
  const canonical = layouts.normalizeLayout({ widgets: [{ id: "sales_summary" }] });
  assert.deepEqual(canonical.widgets[0], { id: "sales_summary", size: "md", hidden: false });
});

test("an unknown widget id is rejected", () => {
  assert.throws(
    () => layouts.normalizeLayout({ widgets: [{ id: "crypto_miner" }] }),
    (error) => error.code === "UNKNOWN_WIDGET" && error.status === 400
  );
});

test("a duplicate widget is rejected", () => {
  assert.throws(
    () => layouts.normalizeLayout({ widgets: [{ id: "sales_summary" }, { id: "sales_summary" }] }),
    (error) => error.code === "DUPLICATE_WIDGET"
  );
});

test("an unknown size is rejected", () => {
  assert.throws(
    () => layouts.normalizeLayout({ widgets: [{ id: "sales_summary", size: "huge" }] }),
    (error) => error.code === "INVALID_WIDGET_SIZE"
  );
});

test("a malformed layout is rejected, but an empty one is tolerated", () => {
  assert.throws(() => layouts.normalizeLayout(null), (e) => e.code === "INVALID_LAYOUT");
  assert.throws(() => layouts.normalizeLayout([1, 2]), (e) => e.code === "INVALID_LAYOUT");
  assert.throws(() => layouts.normalizeLayout({}), (e) => e.code === "INVALID_LAYOUT");
  assert.deepEqual(layouts.normalizeLayout({ widgets: [] }), { widgets: [] });
});

test("a layout with too many widgets is rejected", () => {
  const widgets = Array.from({ length: layouts.MAX_WIDGETS + 1 }, (_, i) => ({
    id: layouts.WIDGET_CATALOG[i % layouts.WIDGET_CATALOG.length].id,
  }));
  assert.throws(
    () => layouts.normalizeLayout({ widgets }),
    (error) => error.code === "LAYOUT_TOO_LARGE"
  );
});

test("a saved layout is reconciled with a grown catalogue", () => {
  const saved = { widgets: [{ id: "sales_summary", size: "xl", hidden: true }] };
  const merged = layouts.reconcileWithCatalog(saved);
  // The saved widget keeps its place and settings...
  const summary = merged.widgets.find((w) => w.id === "sales_summary");
  assert.equal(summary.size, "xl");
  assert.equal(summary.hidden, true);
  // ...and it comes first (the saved order is preserved, newcomers append).
  assert.equal(merged.widgets.length, layouts.WIDGET_CATALOG.length);
  assert.ok(merged.widgets.every((w) => w.id));
  assert.equal(merged.widgets[0].id, "sales_summary");
});

/* -------------------------------------------------------------------------- */
/* Persistence (in-memory pool stub)                                           */
/* -------------------------------------------------------------------------- */

/**
 * An in-memory pool that understands exactly the statements the layout
 * service issues, and records every statement for the scoping assertions.
 */
function makeLayoutPool(initial = {}) {
  const db = new Map(); // "tenantId:username" -> { layout, updated_at }
  for (const [key, value] of Object.entries(initial)) db.set(key, value);

  const statements = [];

  const stub = {
    db,
    statements,
    async query(sql, params = []) {
      statements.push({ sql, params });
      const key = `${Number(params[0])}:${String(params[1])}`;
      if (/SELECT .* FROM user_dashboard_layouts/.test(sql)) {
        const row = db.get(key);
        return row ? [{ ...row }] : [];
      }
      if (/INSERT INTO user_dashboard_layouts/.test(sql)) {
        db.set(key, { layout: params[2], updated_at: new Date("2026-10-22T12:00:00Z") });
        return { affectedRows: 1 };
      }
      if (/DELETE FROM user_dashboard_layouts/.test(sql)) {
        return { affectedRows: db.delete(key) ? 1 : 0 };
      }
      throw new Error(`stub pool: unexpected statement: ${sql.slice(0, 80)}`);
    },
    async queryOne(sql, params = []) {
      statements.push({ sql, params });
      if (/FROM user_dashboard_layouts/.test(sql)) {
        const row = db.get(`${Number(params[0])}:${String(params[1])}`);
        return row ? { ...row } : null;
      }
      throw new Error(`stub pool: unexpected queryOne: ${sql.slice(0, 80)}`);
    },
    async withTransaction(fn) {
      return fn(stub);
    },
  };
  return stub;
}

test("a user without a saved layout gets the default", async () => {
  const stub = makeLayoutPool();
  pool.setPool(stub);
  try {
    const result = await layouts.getLayoutDB(7, "amina");
    assert.equal(result.is_default, true);
    assert.equal(result.layout.widgets.length, layouts.WIDGET_CATALOG.length);
  } finally {
    pool.setPool(null);
  }
});

test("save stores the layout and read-back returns it", async () => {
  const stub = makeLayoutPool();
  pool.setPool(stub);
  try {
    const saved = await layouts.saveLayoutDB(7, "amina", {
      widgets: [
        { id: "live_orders", size: "xl" },
        { id: "sales_summary", size: "md", hidden: true },
      ],
    });
    assert.equal(saved.layout.widgets.length, 2);
    assert.equal(saved.layout.widgets[0].id, "live_orders");

    const readBack = await layouts.getLayoutDB(7, "amina");
    assert.equal(readBack.is_default, false);
    // The saved widgets keep their order; the rest of the catalogue is appended.
    assert.deepEqual(readBack.layout.widgets.slice(0, 2).map((w) => w.id), [
      "live_orders",
      "sales_summary",
    ]);
    assert.equal(readBack.layout.widgets.length, layouts.WIDGET_CATALOG.length);
    const summary = readBack.layout.widgets.find((w) => w.id === "sales_summary");
    assert.equal(summary.hidden, true);
    assert.equal(summary.size, "md");
  } finally {
    pool.setPool(null);
  }
});

test("reset removes the saved layout and falls back to the default", async () => {
  const stub = makeLayoutPool();
  stub.db.set("7:amina", { layout: JSON.stringify({ widgets: [] }), updated_at: new Date() });
  pool.setPool(stub);
  try {
    const reset = await layouts.resetLayoutDB(7, "amina");
    assert.equal(reset.is_default, true);
    assert.equal(reset.deleted, true);
    assert.equal(stub.db.size, 0);

    const readBack = await layouts.getLayoutDB(7, "amina");
    assert.equal(readBack.is_default, true);
  } finally {
    pool.setPool(null);
  }
});

test("reset without a saved layout still answers with the default", async () => {
  const stub = makeLayoutPool();
  pool.setPool(stub);
  try {
    const reset = await layouts.resetLayoutDB(7, "nobody");
    assert.equal(reset.deleted, false);
    assert.equal(reset.layout.widgets.length, layouts.WIDGET_CATALOG.length);
  } finally {
    pool.setPool(null);
  }
});

test("saving an invalid layout never reaches the database", async () => {
  const stub = makeLayoutPool();
  pool.setPool(stub);
  try {
    await assert.rejects(
      () => layouts.saveLayoutDB(7, "amina", { widgets: [{ id: "nope" }] }),
      (error) => error.status === 400
    );
    assert.equal(stub.db.size, 0);
  } finally {
    pool.setPool(null);
  }
});

test("every statement is scoped by tenant_id AND username", async () => {
  const stub = makeLayoutPool();
  stub.db.set("7:amina", {
    layout: JSON.stringify({ widgets: [{ id: "sales_summary" }] }),
    updated_at: new Date(),
  });
  pool.setPool(stub);
  try {
    await layouts.getLayoutDB(7, "amina");
    await layouts.saveLayoutDB(7, "amina", { widgets: [{ id: "sales_summary", size: "lg" }] });
    await layouts.resetLayoutDB(7, "amina");

    const layoutStatements = stub.statements.filter((s) =>
      /user_dashboard_layouts/.test(s.sql)
    );
    assert.ok(layoutStatements.length >= 4, `expected the CRUD statements, saw ${layoutStatements.length}`);

    for (const statement of layoutStatements) {
      const isWhereScoped =
        /tenant_id = \?/.test(statement.sql) && /username = \?/.test(statement.sql);
      const isInsertScoped =
        /INSERT INTO user_dashboard_layouts/.test(statement.sql) &&
        statement.sql.includes("tenant_id, username");
      assert.ok(
        isWhereScoped || isInsertScoped,
        `statement not scoped by tenant and user: ${statement.sql}`
      );
      assert.deepEqual(statement.params.slice(0, 2), [7, "amina"]);
    }
  } finally {
    pool.setPool(null);
  }
});

test("one user never reads the layout of another", async () => {
  const stub = makeLayoutPool();
  stub.db.set("7:amina", {
    layout: JSON.stringify({ widgets: [{ id: "sales_summary", size: "xl", hidden: true }] }),
    updated_at: new Date(),
  });
  pool.setPool(stub);
  try {
    const other = await layouts.getLayoutDB(7, "vikram");
    assert.equal(other.is_default, true, "vikram must not see the layout of amina");

    const otherTenant = await layouts.getLayoutDB(9, "amina");
    assert.equal(otherTenant.is_default, true, "a layout must not leak across tenants");
  } finally {
    pool.setPool(null);
  }
});
