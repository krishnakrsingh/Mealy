/**
 * Combo / bundle pricing (feature 1.21) — pure unit tests.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const bundles = require("../../src/services/bundle.service");

/* -------------------------------------------------------------------------- */
/* Pricing                                                                    */
/* -------------------------------------------------------------------------- */

const components = [
  { price_minor: 12000, quantity: 1 },
  { price_minor: 5000, quantity: 2 },
];

test("a fixed-price bundle ignores the component total", () => {
  const priced = bundles.computeBundlePrice(
    { pricing_mode: "fixed", price_minor: 20000 },
    components
  );
  assert.equal(priced.component_total_minor, 22000);
  assert.equal(priced.price_minor, 20000);
  assert.equal(priced.saving_minor, 2000);
});

test("a fixed price above the components simply saves nothing", () => {
  const priced = bundles.computeBundlePrice({ pricing_mode: "fixed", price_minor: 25000 }, components);
  assert.equal(priced.price_minor, 25000);
  assert.equal(priced.saving_minor, 0);
});

test("a percentage discount applies to the component total", () => {
  const priced = bundles.computeBundlePrice(
    { pricing_mode: "component_discount", discount_type: "percent", discount_value: 10 },
    components
  );
  assert.equal(priced.component_total_minor, 22000);
  assert.equal(priced.price_minor, 19800);
  assert.equal(priced.saving_minor, 2200);
});

test("a flat discount never pushes a bundle below zero", () => {
  const priced = bundles.computeBundlePrice(
    {
      pricing_mode: "component_discount",
      discount_type: "amount",
      discount_value_minor: 999999,
    },
    components
  );
  assert.equal(priced.price_minor, 0);
  assert.equal(priced.saving_minor, 22000);
});

test("a component price override wins over the menu price", () => {
  assert.equal(
    bundles.componentPriceMinor({ price_minor: 9000, price_override_minor: 4000, quantity: 1 }),
    4000
  );
});

/* -------------------------------------------------------------------------- */
/* Selection                                                                  */
/* -------------------------------------------------------------------------- */

const definition = [
  { id: 1, menu_item_id: 10, name: "Burger", quantity: 1, is_choice: false },
  { id: 2, menu_item_id: 11, name: "Fries", quantity: 1, is_choice: false },
  { id: 3, menu_item_id: 12, name: "Cola", is_choice: true, choice_group: "drink" },
  { id: 4, menu_item_id: 13, name: "Water", is_choice: true, choice_group: "drink" },
];

test("a complete selection is accepted", () => {
  assert.deepEqual(
    bundles.validateBundleSelection(definition, [
      { bundle_item_id: 1 },
      { bundle_item_id: 2 },
      { bundle_item_id: 3 },
    ]),
    []
  );
});

test("a missing fixed component is reported", () => {
  const problems = bundles.validateBundleSelection(definition, [
    { bundle_item_id: 1 },
    { bundle_item_id: 3 },
  ]);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /Fries/);
});

test("a choice group needs exactly one pick", () => {
  const problems = bundles.validateBundleSelection(definition, [
    { bundle_item_id: 1 },
    { bundle_item_id: 2 },
  ]);
  assert.match(problems.join(" "), /Choose exactly one item/);
});

test("an item outside the bundle is reported", () => {
  const problems = bundles.validateBundleSelection(definition, [
    { bundle_item_id: 1 },
    { bundle_item_id: 2 },
    { bundle_item_id: 3 },
    { bundle_item_id: 99 },
  ]);
  assert.match(problems.join(" "), /not part of this bundle/);
});

test("cart lines are built from a valid selection", () => {
  const result = bundles.buildBundleCartLines(
    { id: 5, name: "Lunch combo", pricing_mode: "fixed", price_minor: 15000 },
    definition.map((item) => ({ ...item, price_minor: 5000 })),
    [{ bundle_item_id: 1 }, { bundle_item_id: 2 }, { bundle_item_id: 3 }]
  );

  assert.equal(result.lines.length, 3);
  assert.equal(result.price_minor, 15000);
  assert.match(result.lines[2].notes, /drink/);
});

test("an invalid selection cannot become cart lines", () => {
  assert.throws(
    () =>
      bundles.buildBundleCartLines(
        { id: 5, name: "Lunch combo", pricing_mode: "fixed", price_minor: 15000 },
        definition,
        [{ bundle_item_id: 1 }]
      ),
    /INVALID_BUNDLE_SELECTION|needs quantity|Choose exactly one/
  );
});

/* -------------------------------------------------------------------------- */
/* Definition                                                                 */
/* -------------------------------------------------------------------------- */

test("a bundle definition needs a name, a mode and items", () => {
  assert.deepEqual(bundles.validateBundleDefinition({}, []), [
    "A bundle needs a name",
    "pricing_mode must be one of fixed, component_discount",
    "discount_type must be one of none, percent, amount",
    "A bundle needs at least one item",
  ]);
});

test("a choice group needs at least two alternatives", () => {
  const problems = bundles.validateBundleDefinition(
    { name: "Combo", pricing_mode: "fixed", discount_type: "none" },
    [{ menu_item_id: 1, is_choice: true, choice_group: "drink" }]
  );
  assert.match(problems.join(" "), /needs at least two alternatives/);
});

test("a choice item needs a group", () => {
  const problems = bundles.validateBundleDefinition(
    { name: "Combo", pricing_mode: "fixed", discount_type: "none" },
    [{ menu_item_id: 1, is_choice: true }]
  );
  assert.match(problems.join(" "), /needs a choice_group/);
});
