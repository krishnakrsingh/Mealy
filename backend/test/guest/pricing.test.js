/**
 * Server-side repricing tests.
 *
 * These are the security-critical guarantees of the QR ordering flow:
 * the phone NEVER decides what a dish costs.
 */

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const pricing = require("../../src/services/pricing.service");

/**
 * Build a fake menu loader so the tests never touch a database.
 */
function makeLoader(menuData) {
  return async () => ({
    items: new Map((menuData.items || []).map((i) => [i.id, i])),
    variants: new Map((menuData.variants || []).map((v) => [v.id, v])),
    addons: new Map((menuData.addons || []).map((a) => [a.id, a])),
    menusByItem: new Map(Object.entries(menuData.menusByItem || {})),
  });
}

const burger = {
  id: 1,
  title: "Burger",
  price: "100.00",
  is_enabled: 1,
  is_available: 1,
  tax_rate: 0,
  tax_type: "other",
  category_info: { is_enabled: 1, is_guest_visible: 1 },
};

const pizza = {
  id: 2,
  title: "Pizza",
  price: "200.00",
  is_enabled: 1,
  is_available: 1,
  tax_rate: 0,
  tax_type: "other",
  category_info: { is_enabled: 1, is_guest_visible: 1 },
};

test("repriceCart ignores prices supplied by the client", async () => {
  const loader = makeLoader({ items: [burger] });

  const result = await pricing.repriceCart(
    7,
    {
      items: [
        {
          id: 1,
          item_id: 1,
          quantity: 1,
          price: 0.01, // the phone claims it costs 1 paisa
          total: 0.01,
          amount: 1,
        },
      ],
      currency: "INR",
    },
    { loadMenuData: loader }
  );

  assert.equal(result.lines.length, 1);
  assert.equal(result.lines[0].unit_base_minor, 10000, "server price must win");
  assert.equal(result.lines[0].line_total_minor, 10000);
  assert.equal(result.totals.payable_total_minor, 10000);
  assert.equal(result.totals.payable_total_minor !== 1, true);
});

test("repriceCart adds exclusive tax on top of the server price", async () => {
  const loader = makeLoader({
    items: [{ ...burger, tax_rate: 18, tax_type: "exclusive" }],
  });

  const result = await pricing.repriceCart(
    7,
    { items: [{ item_id: 1, quantity: 1, price: 1 }], currency: "INR" },
    { loadMenuData: loader }
  );

  assert.equal(result.lines[0].gross_minor, 10000);
  assert.equal(result.lines[0].tax_minor, 1800);
  assert.equal(result.lines[0].taxable_minor, 10000);
  assert.equal(result.lines[0].line_total_minor, 11800);
  assert.equal(result.totals.items_total_minor, 10000);
  assert.equal(result.totals.tax_total_minor, 1800);
  assert.equal(result.totals.payable_total_minor, 11800);
});

test("repriceCart extracts inclusive tax from the advertised price", async () => {
  const loader = makeLoader({
    items: [{ ...burger, price: "118.00", tax_rate: 18, tax_type: "inclusive" }],
  });

  const result = await pricing.repriceCart(
    7,
    { items: [{ item_id: 1, quantity: 1 }], currency: "INR" },
    { loadMenuData: loader }
  );

  assert.equal(result.lines[0].gross_minor, 11800);
  assert.equal(result.lines[0].tax_minor, 1800);
  assert.equal(result.lines[0].taxable_minor, 10000);
  assert.equal(result.lines[0].line_total_minor, 11800, "inclusive tax is not added again");
  assert.equal(result.totals.payable_total_minor, 11800);
});

test("repriceCart adds addon prices from the database", async () => {
  const loader = makeLoader({
    items: [burger],
    addons: [{ id: 10, item_id: 1, title: "Cheese", price: "50.00" }],
  });

  const result = await pricing.repriceCart(
    7,
    {
      // the client also claims the addon is free
      items: [{ item_id: 1, quantity: 2, addons_ids: [10], addons: [{ id: 10, price: 0 }] }],
      currency: "INR",
    },
    { loadMenuData: loader }
  );

  assert.equal(result.lines[0].unit_addon_minor, 5000);
  assert.equal(result.lines[0].gross_minor, 30000);
  assert.equal(result.lines[0].line_total_minor, 30000);
});

test("repriceCart applies the service charge to the pre-tax subtotal", async () => {
  const loader = makeLoader({ items: [burger, pizza] });

  const result = await pricing.repriceCart(
    7,
    {
      items: [{ item_id: 1, quantity: 1 }, { item_id: 2, quantity: 1 }],
      currency: "INR",
      serviceChargePercent: 10,
    },
    { loadMenuData: loader }
  );

  assert.equal(result.totals.items_total_minor, 30000);
  assert.equal(result.totals.tax_total_minor, 0);
  assert.equal(result.totals.service_charge_minor, 3000);
  assert.equal(result.totals.payable_total_minor, 33000);
});

test("repriceCart applies the service charge after tax is separated", async () => {
  const loader = makeLoader({
    items: [{ ...burger, tax_rate: 10, tax_type: "exclusive" }],
  });

  const result = await pricing.repriceCart(
    7,
    {
      items: [{ item_id: 1, quantity: 1 }],
      currency: "INR",
      serviceChargePercent: 10,
    },
    { loadMenuData: loader }
  );

  assert.equal(result.totals.items_total_minor, 10000);
  assert.equal(result.totals.tax_total_minor, 1000);
  assert.equal(result.totals.service_charge_minor, 1000);
  assert.equal(result.totals.payable_total_minor, 12000);
});

test("repriceCart uses the variant price instead of the base price", async () => {
  const loader = makeLoader({
    items: [burger],
    variants: [{ id: 20, item_id: 1, title: "Large", price: "150.00" }],
  });

  const result = await pricing.repriceCart(
    7,
    { items: [{ item_id: 1, variant_id: 20, quantity: 1, price: 5 }], currency: "INR" },
    { loadMenuData: loader }
  );

  assert.equal(result.lines[0].unit_base_minor, 15000);
  assert.equal(result.lines[0].line_total_minor, 15000);
});

test("repriceCart drops items that are not available and reports them", async () => {
  const loader = makeLoader({
    items: [burger, { ...pizza, is_available: 0 }],
  });

  const result = await pricing.repriceCart(
    7,
    { items: [{ item_id: 1 }, { item_id: 2 }], currency: "INR" },
    { loadMenuData: loader }
  );

  assert.equal(result.lines.length, 1);
  assert.equal(result.lines[0].item_id, 1);
  assert.equal(result.rejected.length, 1);
  assert.equal(result.rejected[0].reason, "ITEM_UNAVAILABLE");
  assert.equal(result.totals.payable_total_minor, 10000);
});

test("repriceCart rejects an addon that belongs to a different item", async () => {
  const loader = makeLoader({
    items: [burger, pizza],
    addons: [{ id: 10, item_id: 99, title: "Cheese", price: "50.00" }],
  });

  const result = await pricing.repriceCart(
    7,
    { items: [{ item_id: 1, addon_ids: [10] }, { item_id: 2 }], currency: "INR" },
    { loadMenuData: loader }
  );

  assert.equal(result.lines.length, 1);
  assert.equal(result.lines[0].item_id, 2);
  assert.equal(result.rejected.length, 1);
  assert.equal(result.rejected[0].reason, "ADDON_NOT_FOUND");
  assert.equal(result.totals.payable_total_minor, 20000);
});

test("repriceCart throws when nothing in the cart can be ordered", async () => {
  const loader = makeLoader({ items: [{ ...burger, is_enabled: 0 }] });

  await assert.rejects(
    () =>
      pricing.repriceCart(
        7,
        { items: [{ item_id: 1 }], currency: "INR" },
        { loadMenuData: loader }
      ),
    (error) => error.code === "NO_ORDERABLE_ITEMS" && error.status === 422
  );
});

test("repriceCart rejects an empty cart", async () => {
  await assert.rejects(
    () => pricing.repriceCart(7, { items: [], currency: "INR" }, { loadMenuData: makeLoader({}) }),
    (error) => error.code === "CART_EMPTY" && error.status === 400
  );
});

test("normalizeRequestedItems strips every money field", () => {
  const normalised = pricing.normalizeRequestedItems([
    { id: 3, quantity: 2, price: 999, total: 999, amount: 999, tax: 50, notes: "no onions" },
  ]);

  assert.equal(normalised.length, 1);
  assert.deepEqual(Object.keys(normalised[0]).sort(), [
    "addon_ids",
    "item_id",
    "notes",
    "quantity",
    "variant_id",
  ]);
  assert.equal(normalised[0].item_id, 3);
  assert.equal(normalised[0].quantity, 2);
  assert.equal("price" in normalised[0], false);
});

test("computeLineTotals keeps integer minor units", () => {
  const line = pricing.computeLineTotals({
    baseMinor: 3333,
    addonMinor: 667,
    quantity: 3,
    taxRate: 5,
    taxType: "exclusive",
  });

  assert.equal(Number.isInteger(line.line_total_minor), true);
  assert.equal(line.gross_minor, 12000);
  assert.equal(line.tax_minor, 600);
  assert.equal(line.line_total_minor, 12600);
});

test("computeCartTotals never loses a minor unit", () => {
  const totals = pricing.computeCartTotals(
    [
      { taxable_minor: 3333, tax_minor: 1, gross_minor: 3334 },
      { taxable_minor: 3333, tax_minor: 1, gross_minor: 3334 },
    ],
    { serviceChargePercent: 10 }
  );

  assert.equal(totals.items_total_minor, 6666);
  assert.equal(totals.tax_total_minor, 2);
  assert.equal(totals.service_charge_minor, 667);
  assert.equal(
    totals.payable_total_minor,
    totals.items_total_minor + totals.tax_total_minor + totals.service_charge_minor
  );
});
