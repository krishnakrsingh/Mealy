/**
 * Recipe consumption is read from the database, never from the request
 * (MON-02).
 *
 * The POS cart used to carry its own `recipeItems`. A client that omitted them
 * sold food without moving stock; a client that forged them could move any
 * inventory row it liked. The deduction now queries `menu_item_recipes` for
 * the menu item, its variant and its addons.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });

const { applyInventoryDeduction } = require("../../src/services/pos.service");

const TENANT_ID = 7;
const MENU_ITEM = 10;

/** The recipe rows the database holds for the fixture. */
const RECIPES = [
  /* always applies */
  {
    menu_item_id: MENU_ITEM,
    variant_id: 0,
    addon_id: 0,
    inventory_item_id: 100,
    recipe_quantity: 0.5,
    ingredient_title: "Flour",
    unit: "kg",
  },
  /* only the large variant */
  {
    menu_item_id: MENU_ITEM,
    variant_id: 5,
    addon_id: 0,
    inventory_item_id: 101,
    recipe_quantity: 2,
    ingredient_title: "Cheese",
    unit: "kg",
  },
  /* only when the addon is on the line */
  {
    menu_item_id: MENU_ITEM,
    variant_id: 0,
    addon_id: 3,
    inventory_item_id: 102,
    recipe_quantity: 1.5,
    ingredient_title: "Bacon",
    unit: "kg",
  },
  /* a different menu item, never in the cart */
  {
    menu_item_id: 99,
    variant_id: 0,
    addon_id: 0,
    inventory_item_id: 999,
    recipe_quantity: 1000,
    ingredient_title: "Not ordered",
    unit: "kg",
  },
];

const STOCK = 100;

function fakeConn(recipes = RECIPES) {
  const calls = [];

  const query = async (sql, params = []) => {
    calls.push({ sql: String(sql), params });

    if (/FROM menu_item_recipes/.test(sql)) {
      const ids = params.slice(1).map(Number);
      return [recipes.filter((r) => ids.includes(Number(r.menu_item_id))), []];
    }
    if (/FROM inventory_items/.test(sql)) {
      return [[{ id: 100, title: "Stock", quantity: STOCK, unit: "kg", min_quantity_threshold: 10, status: "in", cost_price: 1 }], []];
    }
    return [[], []];
  };

  return { calls, query };
}

test("a cart with no recipeItems still deducts the recipe stock", async () => {
  const conn = fakeConn();

  const movements = await applyInventoryDeduction(
    conn,
    TENANT_ID,
    [
      {
        id: MENU_ITEM,
        quantity: 2,
        variant_id: 5,
        addons_ids: [3],
        /* deliberately absent: recipeItems */
      },
    ],
    { invoiceId: 900, username: "cashier" }
  );

  const byItem = Object.fromEntries(movements.map((m) => [m.inventory_item_id, m.quantity]));

  assert.equal(byItem[100], 1, "the base recipe uses 0.5 x 2");
  assert.equal(byItem[101], 4, "the variant recipe uses 2 x 2");
  assert.equal(byItem[102], 3, "the addon recipe uses 1.5 x 2");
  assert.equal(byItem[999], undefined, "an unordered item must not move stock");

  assert.equal(movements.length, 3);
});

test("a recipe row of another variant does not apply", async () => {
  const conn = fakeConn();

  const movements = await applyInventoryDeduction(
    conn,
    TENANT_ID,
    [{ id: MENU_ITEM, quantity: 1, variant_id: 7, addons_ids: [] }],
    { username: "cashier" }
  );

  const ids = movements.map((m) => m.inventory_item_id);
  assert.deepEqual(ids, [100], "only the base recipe applies to an unknown variant");
  assert.equal(movements[0].quantity, 0.5);
});

test("recipe data supplied by the client is ignored", async () => {
  const conn = fakeConn();

  const movements = await applyInventoryDeduction(
    conn,
    TENANT_ID,
    [
      {
        id: MENU_ITEM,
        quantity: 1,
        variant_id: 0,
        addons_ids: [],
        /* the forgery: a huge movement on an unrelated inventory row */
        recipeItems: [
          {
            inventory_item_id: 999,
            recipe_quantity: 1000,
            variant_id: 0,
            addon_id: 0,
            ingredient_title: "Not ordered",
            unit: "kg",
          },
        ],
      },
    ],
    { username: "cashier" }
  );

  assert.deepEqual(
    movements.map((m) => m.inventory_item_id),
    [100],
    "the forged recipe must not create a movement"
  );
  assert.equal(movements[0].quantity, 0.5);
});
