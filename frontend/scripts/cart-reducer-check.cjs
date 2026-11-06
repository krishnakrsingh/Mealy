/**
 * Node check for the POS cart reducer + pos utils (no deps).
 * Run: node scripts/cart-reducer-check.cjs
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const assert = require("node:assert/strict");
const { pathToFileURL } = require("url");

const srcDir = path.join(__dirname, "..", "src", "views", "pos");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cart-check-"));
function toMjs(name) {
  const code = fs.readFileSync(path.join(srcDir, name), "utf8");
  const dest = path.join(tmp, name.replace(".js", ".mjs"));
  fs.writeFileSync(dest, code);
  return pathToFileURL(dest).href;
}

(async () => {
  const cart = await import(toMjs("cartReducer.js"));
  const utils = await import(toMjs("posUtils.js"));
  let passed = 0;
  const ok = (n) => { passed += 1; console.log("  ok - " + n); };

  assert.deepEqual(cart.addItem([], { id: 1, price: 10 }), [{ id: 1, price: 10, quantity: 1, notes: null }]);
  ok("addItem appends quantity 1");

  assert.equal(cart.incrementQuantity([{ id: 1, quantity: 1 }], 0)[0].quantity, 2);
  ok("incrementQuantity +1");

  assert.equal(cart.decrementQuantity([{ id: 1, quantity: 1 }], 0).length, 0);
  ok("decrementQuantity removes at zero");

  assert.deepEqual(cart.removeItem([{ id: 1 }, { id: 2 }], 0), [{ id: 2 }]);
  ok("removeItem drops index");

  assert.equal(cart.setNotes([{ id: 1 }], 0, "less spice")[0].notes, "less spice");
  ok("setNotes");

  const state = { cartItems: [] };
  const next = cart.cartReducer(state, { type: "ADD", item: { id: 9 } });
  assert.equal(next.cartItems.length, 1);
  assert.equal(state.cartItems.length, 0);
  ok("cartReducer is pure");

  const summary = utils.calculateOrderSummary(
    [{ price: 100, quantity: 2, tax_rate: 10, tax_type: "exclusive" }],
    5
  );
  assert.equal(summary.itemsTotal, 200);
  assert.equal(summary.taxTotal, 20);
  assert.equal(summary.serviceChargeTotal, 10);
  assert.equal(summary.payableTotal, 230);
  ok("calculateOrderSummary exclusive tax + service charge");

  const inclusive = utils.calculateOrderSummary(
    [{ price: 110, quantity: 1, tax_rate: 10, tax_type: "inclusive" }],
    null
  );
  assert.equal(inclusive.itemsTotal, 100);
  assert.equal(inclusive.taxTotal, 10);
  ok("calculateOrderSummary inclusive tax");

  assert.equal(
    utils.canPrepareMenuItem({ title: "X", recipeItems: [{ variant_id: 0, addon_id: 0, inventory_item_id: 1, recipe_quantity: 2, current_quantity: 1, ingredient_title: "Flour" }] }, 1),
    false
  );
  assert.equal(utils.canPrepareMenuItem({ title: "X", recipeItems: [] }, 1), true);
  ok("canPrepareMenuItem stock guard");

  assert.equal(utils.comboSelectionComplete({ id: 1, items: [{ is_choice: 1, choice_group: "g" }] }, {}), false);
  assert.equal(utils.comboSelectionComplete({ id: 1, items: [{ is_choice: 1, choice_group: "g" }] }, { 1: { g: 5 } }), true);
  ok("comboSelectionComplete");

  console.log(`cart reducer check passed (${passed} groups).`);
  fs.rmSync(tmp, { recursive: true, force: true });
})().catch((e) => { console.error(e); process.exit(1); });
