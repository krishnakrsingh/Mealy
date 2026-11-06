/**
 * Menu priority / dish-number search (18.6).
 *
 * A dish number IS the menu item id. Typing a number in the lookup resolves
 * exactly the dish carrying that number for the tenant — the exact match wins
 * over any title that merely contains the digits — and the lookup is always
 * tenant scoped. The menu priority (`sort_order`) order of the catalogue is
 * preserved end to end.
 *
 * The menu service reads through `getMySqlPromiseConnection`, so the test
 * installs a connection factory instead of the pool (no MySQL needed).
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const mysql = require("../../src/config/mysql.db");
const menu = require("../../src/services/menu_item.service");

/* -------------------------------------------------------------------------- */
/* Stubbed connection                                                         */
/* -------------------------------------------------------------------------- */

const ITEMS = [
  { id: 7, tenant_id: 1, title: "Margherita", price: 250, sort_order: 10, is_enabled: 1 },
  { id: 12, tenant_id: 1, title: "Farmhouse", price: 350, sort_order: 20, is_enabled: 1 },
  { id: 41, tenant_id: 1, title: "Pizza 12 inch", price: 400, sort_order: 30, is_enabled: 1 },
  { id: 12, tenant_id: 2, title: "Falafel Wrap", price: 180, sort_order: 5, is_enabled: 1 },
];

let lastSql = null;
let lastParams = null;

function installStub() {
  mysql.setConnectionFactory(async () => ({
    query: async (sql, params) => {
      lastSql = sql;
      lastParams = params;
      if (sql.includes("WHERE i.id = ? AND i.tenant_id = ?")) {
        const row = ITEMS.find(
          (item) => item.id === Number(params[0]) && item.tenant_id === params[1]
        );
        return [row ? [row] : []];
      }
      if (sql.includes("WHERE i.tenant_id = ?")) {
        const rows = ITEMS.filter((item) => item.tenant_id === params[0]);
        return [rows];
      }
      return [[]];
    },
    release: () => {},
  }));
}

/* -------------------------------------------------------------------------- */
/* Dish-number lookup                                                         */
/* -------------------------------------------------------------------------- */

test("a numeric dish-number lookup resolves exactly the dish with that number", async () => {
  installStub();
  try {
    const dish = await menu.getMenuItemDB(12, 1);
    assert.ok(dish, "the dish was found");
    assert.equal(dish.id, 12);
    assert.equal(dish.title, "Farmhouse", "the dish with the number wins over a title match");
    assert.notEqual(dish.title, "Pizza 12 inch");

    assert.equal(lastParams[0], 12);
    assert.equal(lastParams[1], 1);
    assert.match(lastSql, /WHERE i\.id = \? AND i\.tenant_id = \?/);
  } finally {
    mysql.setConnectionFactory(null);
  }
});

test("a dish number of another tenant resolves to nothing", async () => {
  installStub();
  try {
    const dish = await menu.getMenuItemDB(12, 3);
    assert.equal(dish, undefined, "tenant 3 has no dish number 12");
    assert.equal(lastParams[1], 3, "the lookup was tenant scoped");
  } finally {
    mysql.setConnectionFactory(null);
  }
});

/* -------------------------------------------------------------------------- */
/* Menu priority                                                              */
/* -------------------------------------------------------------------------- */

test("the catalogue keeps the menu priority order of the tenant", async () => {
  installStub();
  try {
    const items = await menu.getAllMenuItemsDB(1);
    assert.deepEqual(
      items.map((item) => `${item.id}:${item.sort_order}`),
      ["7:10", "12:20", "41:30"],
      "the priority order is preserved"
    );
    assert.ok(items.every((item) => item.tenant_id === 1), "only the tenant's dishes are listed");
    assert.match(lastSql, /WHERE i\.tenant_id = \?/);
  } finally {
    mysql.setConnectionFactory(null);
  }
});
