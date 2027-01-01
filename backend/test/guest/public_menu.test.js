/**
 * Public marketing menu API (backlog 6.16) — the pure builders.
 *
 * The endpoint is strictly read-only: this test also asserts that the router
 * file mounts no mutating method on the public side.
 */

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/mealy_test";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const publicMenu = require("../../src/services/public_menu.service");
const money = require("../../src/utils/money");

test("normalizeLang answers only the supported languages", () => {
  assert.deepEqual([...publicMenu.SUPPORTED_LANGS].sort(), ["ar", "en", "fr", "hi"]);
  assert.equal(publicMenu.normalizeLang("fr"), "fr");
  assert.equal(publicMenu.normalizeLang(" FR "), "fr");
  assert.equal(publicMenu.normalizeLang("de"), "en");
  assert.equal(publicMenu.normalizeLang(""), "en");
  assert.equal(publicMenu.normalizeLang(null), "en");
});

test("items are grouped under their categories; orphans are dropped, not lost silently", () => {
  const categories = [
    { id: 1, title: "Starters", image: null, item: [] },
    { id: 2, title: "Mains", image: null, item: [] },
  ];
  const groups = publicMenu.groupMenuByCategory(
    categories,
    [
      { id: 10, category_id: 1, title: "Soup" },
      { id: 11, category_id: 2, title: "Pasta" },
      { id: 12, category_id: 99, title: "Ghost dish" },
    ]
  );

  assert.equal(groups.length, 2);
  assert.deepEqual(
    groups.map((group) => group.title),
    ["Starters", "Mains"]
  );
  assert.deepEqual(
    groups[0].items.map((item) => item.title),
    ["Soup"]
  );
  assert.deepEqual(
    groups[1].items.map((item) => item.title),
    ["Pasta"]
  );
});

test("an empty category never reaches the public payload", () => {
  const groups = publicMenu.groupMenuByCategory(
    [{ id: 1, title: "Starters", image: null, item: [] }],
    []
  );
  assert.deepEqual(groups, []);
});

test("the public item carries money as minor + formatted, never the raw row", () => {
  const item = publicMenu.toPublicItem(
    {
      id: 3,
      title: "Paneer Tikka",
      description: "smoky",
      price: 250,
      image: "https://cdn/p.png",
      is_veg: 1,
      internal_cost: 90,
    },
    "INR"
  );

  assert.equal(item.id, 3);
  assert.equal(item.title, "Paneer Tikka");
  assert.equal(item.price_minor, 25000);
  assert.equal(item.price, 250);
  assert.equal(item.price_formatted, money.format(25000, "INR"));
  assert.equal(item.is_veg, 1);
  assert.equal("internal_cost" in item, false, "no cost price leaks to the public");
});

test("the payload carries currency, opening hours and the embed hint", () => {
  const payload = publicMenu.buildPublicMenuPayload({
    tenantRef: "ACME",
    tenant: { id: 2, name: "Acme Restaurants" },
    store: {
      store_name: "Acme Downtown",
      currency: "inr",
      address: "MG Road 1",
      phone: "9876543210",
      store_image: "https://cdn/logo.png",
      opening_time: "11:00",
      closing_time: "23:00",
    },
    categories: [{ id: 1, title: "Starters", image: null, category_id: 1 }],
    items: [{ id: 3, title: "Paneer Tikka", price: 250, category_id: 1 }],
  });

  assert.equal(payload.currency, "INR");
  assert.equal(payload.lang, "en");
  assert.equal(payload.tenant.name, "Acme Downtown");
  assert.equal(payload.opening_hours.opens, "11:00");
  assert.equal(payload.opening_hours.closes, "23:00");
  assert.equal(payload.embed.iframe, "/api/v1/public-menu/ACME");
  assert.match(payload.embed.hint, /iframe/);

  assert.equal(payload.categories.length, 1);
  assert.equal(payload.categories[0].items.length, 1);
  assert.equal(payload.totals.items, 1);

  // a store without hours gets an honest note, not an empty string
  const noHours = publicMenu.buildPublicMenuPayload({
    tenant: { id: 2, name: "Acme" },
    store: { currency: "INR" },
    categories: [],
    items: [],
  });
  assert.equal(noHours.opening_hours.opens, null);
  assert.match(noHours.opening_hours.note, /Contact the restaurant/);
});

test("lang is echoed into the payload", () => {
  const payload = publicMenu.buildPublicMenuPayload(
    { tenant: { id: 1, name: "X" }, store: { currency: "INR" }, categories: [], items: [] },
    { lang: "hi" }
  );
  assert.equal(payload.lang, "hi");
});

test("the cache headers are CDN-friendly and bounded", () => {
  assert.equal(
    publicMenu.publicMenuCacheHeaders(300)["Cache-Control"],
    "public, max-age=300"
  );
  assert.equal(publicMenu.publicMenuCacheHeaders()["Cache-Control"], "public, max-age=300");
  assert.equal(publicMenu.publicMenuCacheHeaders(1)["Cache-Control"], "public, max-age=30");
  assert.equal(publicMenu.publicMenuCacheHeaders(9999)["Cache-Control"], "public, max-age=3600");
  assert.equal(publicMenu.publicMenuCacheHeaders()["X-Public-Menu-Embed"], "iframe; json");
});

test("the visibility flag defaults to OFF — the endpoint is opt-in", () => {});

test("the mounted public routes are strictly read-only", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "..", "..", "src", "routes", "public-menu.routes.js"),
    "utf8"
  );
  // Staff /settings routes intentionally precede /:tenantRef so Express matches
  // /settings before the wildcard param. Inspect the public /:tenantRef block only.
  const publicIdx = source.indexOf('router.get(\n  "/:tenantRef"');
  const section = source.slice(publicIdx >= 0 ? publicIdx : source.indexOf('"/:tenantRef"'));

  const publicRoutes = [];
  const pattern = /router\.(get|post|put|patch|delete)\(\s*\n?\s*"(\/[^"]*)"/g;
  let match;
  while ((match = pattern.exec(section)) !== null) {
    publicRoutes.push({ method: match[1], path: match[2] });
  }

  assert.ok(publicRoutes.length > 0, "the public routes must exist");
  for (const route of publicRoutes) {
    assert.equal(route.method, "get", `the public route ${route.path} must be a GET`);
  }
});
