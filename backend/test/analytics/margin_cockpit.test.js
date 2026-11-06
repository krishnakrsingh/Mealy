/**
 * FEA-04 — margin cockpit: worst-5 ranking, what-if simulate, matrix.
 * Pure helpers plus the DB cockpit on a stub pool. No live MySQL.
 */

process.env.NODE_ENV = "test";

const test = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../../src/db/pool");
const cockpit = require("../../src/services/margin_cockpit.service");
const recipeCost = require("../../src/services/recipe_cost.service");

test.afterEach(() => {
  pool.setPool(null);
});

/* ------------------------------------------------------------ pure --- */

test("monthRange bounds a YYYY-MM month inclusively", () => {
  assert.deepEqual(cockpit.monthRange("2026-11"), {
    month: "2026-11",
    from: "2026-11-01 00:00:00",
    to: "2026-11-30 23:59:59",
  });
  assert.deepEqual(cockpit.monthRange("2024-02").to, "2024-02-29 23:59:59");
  assert.throws(() => cockpit.monthRange("Nov 2026"), /month must be YYYY-MM/);
  assert.throws(() => cockpit.monthRange("2026-13"), /month must be YYYY-MM/);
});

test("rankMarginLosers sorts lowest margin % first, ties by volume", () => {
  const items = [
    { menu_item_id: 1, margin_percent: 10, quantity_sold: 5 },
    { menu_item_id: 2, margin_percent: -20, quantity_sold: 50 },
    { menu_item_id: 3, margin_percent: 10, quantity_sold: 99 },
    { menu_item_id: 4, margin_percent: 0, quantity_sold: 10 },
  ];
  const ranked = cockpit.rankMarginLosers(items);
  assert.deepEqual(ranked.map((i) => i.menu_item_id), [2, 4, 3, 1]);
  // Original array untouched (pure).
  assert.equal(items[0].menu_item_id, 1);
});

test("classification mirrors the reports matrix rule", () => {
  assert.equal(cockpit.classifyMenuItem(1.2, 1.1), "star");
  assert.equal(cockpit.classifyMenuItem(0.8, 1.2), "plowhorse");
  assert.equal(cockpit.classifyMenuItem(1.4, 0.7), "puzzle");
  assert.equal(cockpit.classifyMenuItem(0.5, 0.4), "dog");
  assert.equal(cockpit.classifyMenuItem(1, 1), "star");
});

test("classifyMatrix splits the month into star/plowhorse/puzzle/dog", () => {
  const matrix = cockpit.classifyMatrix([
    { menu_item_id: 1, quantity_sold: 100, margin_percent: 50 },
    { menu_item_id: 2, quantity_sold: 20, margin_percent: 20 },
    { menu_item_id: 3, quantity_sold: 90, margin_percent: 5 },
    { menu_item_id: 4, quantity_sold: 10, margin_percent: 2 },
  ]);
  const byId = Object.fromEntries(matrix.map((row) => [row.menu_item_id, row.classification]));
  assert.equal(byId[1], "star");
  assert.equal(byId[2], "plowhorse");
  assert.equal(byId[3], "puzzle");
  assert.equal(byId[4], "dog");
  // Averages: qty 55, margin 19.25 -> indices follow the reports averages.
  assert.ok(matrix[0].popularity_index > 1);
  assert.ok(matrix[0].margin_index > 1);
});

test("simulateMarginForPrice reuses computeMargin", () => {
  const sim = cockpit.simulateMarginForPrice(200, 120);
  assert.equal(sim.margin, 80);
  assert.equal(sim.margin_percent, 40);
  const loss = cockpit.simulateMarginForPrice(100, 130);
  assert.equal(loss.is_loss_making, true);
});

/* --------------------------------------------------- stubbed DB path --- */

test("simulatePriceChange prices the what-if on the current recipe cost", async () => {
  pool.setPool({
    query: async (sql, params) => {
      if (/FROM menu_items mi/i.test(sql)) {
        return [{
          id: params[0], title: "Paneer", price: 199, net_price: null,
          tax_id: null, is_enabled: 1, tax_rate: 0, tax_type: null,
        }];
      }
      if (/FROM menu_item_recipes mir/i.test(sql)) {
        return [{
          id: 1, menu_item_id: params[0], variant_id: 0, addon_id: 0,
          inventory_item_id: 11, quantity: 1, wastage_percent: 0,
          notes: null, recipe_unit: "g", ingredient_title: "Paneer", item_unit: "g",
          cost_price: 120, stock_quantity: 100, variant_title: null, addon_title: null,
        }];
      }
      return [];
    },
    queryOne: async (sql, params) => {
      if (/FROM menu_items mi/i.test(sql)) {
        return {
          id: params[0], title: "Paneer", price: 199, net_price: null,
          tax_id: null, is_enabled: 1, tax_rate: 0, tax_type: null,
        };
      }
      return null;
    },
  });

  const out = await cockpit.simulatePriceChange(7, { menuItemId: 42, newPrice: 249 });
  assert.equal(out.menu_item_id, 42);
  assert.equal(out.title, "Paneer");
  assert.equal(out.current_cost, 120);
  assert.equal(out.new_price, 249);
  assert.equal(out.new_margin, 129);
  assert.equal(out.new_margin_percent, 51.81);
  assert.equal(out.breakeven_price, 120);
  await assert.rejects(
    cockpit.simulatePriceChange(7, { newPrice: 10 }),
    /menuItemId is required/
  );
  await assert.rejects(
    cockpit.simulatePriceChange(7, { menuItemId: 1, newPrice: -1 }),
    /non-negative/
  );
});

test("getMarginCockpitDB ranks the worst-5 with WHY provenance", async () => {
  // Six dishes: attrition #6 must drop out of the worst 5.
  const sales = [
    { menu_item_id: 61, title: "Best", quantity_sold: 90, revenue: 18000, min_paid_price: 200, max_paid_price: 200, avg_paid_price: 200, current_price: 200 },
    { menu_item_id: 62, title: "Loser A", quantity_sold: 60, revenue: 6000, min_paid_price: 100, max_paid_price: 100, avg_paid_price: 100, current_price: 100 },
    { menu_item_id: 63, title: "Loser B", quantity_sold: 50, revenue: 4000, min_paid_price: 80, max_paid_price: 80, avg_paid_price: 80, current_price: 80 },
    { menu_item_id: 64, title: "Loser C", quantity_sold: 40, revenue: 2400, min_paid_price: 60, max_paid_price: 60, avg_paid_price: 60, current_price: 60 },
    { menu_item_id: 65, title: "Loser D", quantity_sold: 30, revenue: 1500, min_paid_price: 50, max_paid_price: 50, avg_paid_price: 50, current_price: 50 },
    { menu_item_id: 66, title: "Loser E", quantity_sold: 20, revenue: 800, min_paid_price: 40, max_paid_price: 40, avg_paid_price: 40, current_price: 40 },
  ];
  const costByItem = { 61: 100, 62: 110, 63: 88, 64: 60, 65: 46, 66: 42 };

  pool.setPool({
    query: async (sql, params = []) => {
      const s = String(sql);
      if (/FROM order_items oi/i.test(s) && /GROUP BY/i.test(s)) return sales;
      if (/FROM menu_item_recipes mir/i.test(s)) {
        const menuItemId = Number(params[0]);
        return [{
          id: 1, menu_item_id: menuItemId, variant_id: 0, addon_id: 0,
          inventory_item_id: menuItemId + 100, quantity: 1, wastage_percent: 0,
          notes: null, recipe_unit: "g", ingredient_title: `Ingredient ${menuItemId}`,
          item_unit: "g", cost_price: costByItem[menuItemId] || 0,
          stock_quantity: 10, variant_title: null, addon_title: null,
        }];
      }
      if (/FROM cost_change_log c/i.test(s)) {
        return [{
          id: 9, inventory_item_id: params[1], item_title: "Cheese",
          source: "purchase", old_cost: 40, new_cost: 55, variance: 15,
          created_at: "2026-11-02T00:00:00.000Z",
        }];
      }
      if (/FROM wastage_entries/i.test(s)) {
        return [{ inventory_item_id: params[1], wastage_cost: 120.5, wastage_quantity: 2 }];
      }
      return [];
    },
    queryOne: async () => null,
  });

  const out = await cockpit.getMarginCockpitDB(7, { month: "2026-11" });
  assert.equal(out.month, "2026-11");
  assert.equal(out.top5.length, 5);
  assert.equal(out.top5[0].menu_item_id, 62); // -10% margin, worst
  assert.equal(out.top5[0].margin_percent, -10);
  assert.ok(!out.top5.some((row) => row.menu_item_id === 61)); // best dish excluded
  assert.equal(out.top5[0].why.last_cost_change.source, "purchase");
  assert.equal(out.top5[0].why.last_cost_change.variance, 15);
  assert.equal(out.top5[0].why.wastage_total, 120.5);
  assert.equal(out.top5[0].why.price_history.current_price, 100);
  assert.equal(out.matrix.length, 6);
  assert.equal(out.counts.star + out.counts.plowhorse + out.counts.puzzle + out.counts.dog, 6);
});
