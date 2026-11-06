/**
 * The entity registry of the import engine.
 */

"use strict";

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const config = require("../../src/services/import_config.service");

/** The entities the platform promised to support. */
const EXPECTED = [
  "menu_items",
  "categories",
  "variants",
  "addons",
  "modifier_groups",
  "taxes",
  "payment_types",
  "tables",
  "floors",
  "customers",
  "suppliers",
  "inventory_items",
  "recipes",
  "employees",
  "users",
  "staff",
  "discounts",
  "coupons",
  "orders",
  "menus",
  "kitchen_stations",
  "printers",
  "opening_stock",
];

test("every promised entity is registered", () => {
  const keys = config.listEntities().map((entity) => entity.key);
  for (const key of EXPECTED) {
    assert.ok(keys.includes(key), `the entity "${key}" must be registered`);
  }
});

test("the orders are read only", () => {
  assert.equal(config.getEntity("orders").readOnly, true);
  assert.ok(!config.listImportableEntities().some((entity) => entity.key === "orders"));
});

test("every entity has a unique key and a table", () => {
  const keys = new Set();
  for (const entity of config.listEntities()) {
    assert.ok(!keys.has(entity.key), `duplicate entity "${entity.key}"`);
    keys.add(entity.key);
    assert.match(entity.table, /^[a-z_][a-z0-9_]*$/, `bad table name "${entity.table}"`);
    assert.ok(entity.columns.length > 0, `"${entity.key}" has no column`);
  }
});

test("every column has a unique field and a known type", () => {
  const types = new Set([
    "string",
    "text",
    "email",
    "phone",
    "number",
    "money",
    "integer",
    "bool",
    "date",
    "datetime",
    "time",
    "enum",
    "ref",
  ]);

  for (const entity of config.listEntities()) {
    const fields = new Set();
    for (const column of entity.columns) {
      assert.ok(!fields.has(column.field), `duplicate field "${column.field}" in ${entity.key}`);
      fields.add(column.field);
      assert.ok(types.has(column.type), `unknown type "${column.type}" in ${entity.key}`);
      assert.match(column.column, /^[a-z_][a-z0-9_]*$/, `bad column "${column.column}"`);
      if (column.type === "enum") {
        assert.ok(Array.isArray(column.options) && column.options.length, `${entity.key}.${column.field} has no option`);
      }
      if (column.type === "ref") {
        assert.ok(column.ref && column.ref.entity, `${entity.key}.${column.field} has no reference`);
        assert.ok(
          config.findEntity(column.ref.entity),
          `${entity.key}.${column.field} points at the unknown entity "${column.ref.entity}"`
        );
      }
    }
  }
});

test("the upsert key of an entity points at real columns", () => {
  for (const entity of config.listEntities()) {
    assert.ok(entity.upsertKey.length > 0, `"${entity.key}" has no business key`);
    for (const field of entity.upsertKey) {
      const column = config.findColumn(entity, field);
      assert.ok(column, `"${entity.key}" has no column "${field}"`);
      assert.equal(column.upsertKey, true, `"${entity.key}.${field}" is not marked as a key column`);
    }
  }
});

test("a reference only points at a column of its target entity", () => {
  for (const entity of config.listEntities()) {
    for (const column of entity.columns) {
      if (column.type !== "ref") continue;
      const target = config.getEntity(column.ref.entity);
      for (const matchColumn of column.ref.matchColumns) {
        const found = target.columns.find((candidate) => candidate.column === matchColumn);
        assert.ok(found, `"${entity.key}.${column.field}" matches on the unknown column "${matchColumn}"`);
      }
      for (const targetColumn of Object.keys(column.ref.scope || {})) {
        const found = target.columns.find((candidate) => candidate.column === targetColumn);
        assert.ok(found, `"${entity.key}.${column.field}" is scoped by the unknown column "${targetColumn}"`);
      }
    }
  }
});

/* -------------------------------------------------------------------------- */
/* Auto mapping                                                                 */
/* -------------------------------------------------------------------------- */

test("an exact header is mapped", () => {
  const result = config.autoMapHeaders("menu_items", ["title", "price"]);
  assert.equal(result.mapping.title, "title");
  assert.equal(result.mapping.price, "price");
  assert.equal(result.confidence.title, 1);
});

test("a human header is mapped to the field of the entity", () => {
  const result = config.autoMapHeaders("menu_items", ["Item Name", "Price", "Category Name"]);
  assert.equal(result.mapping["Item Name"], "title");
  assert.equal(result.mapping["Price"], "price");
  assert.equal(result.mapping["Category Name"], "category");
});

test("an alias of a column is mapped", () => {
  const result = config.autoMapHeaders("menu_items", ["Dish Name", "MRP"]);
  assert.equal(result.mapping["Dish Name"], "title");
  assert.equal(result.mapping["MRP"], "price");
});

test("a header that matches nothing is left unmapped", () => {
  const result = config.autoMapHeaders("menu_items", ["Item Name", "Colour of the plate"]);
  assert.equal(result.mapping["Item Name"], "title");
  assert.deepEqual(result.unmapped, ["Colour of the plate"]);
});

test("a column is never mapped twice", () => {
  const result = config.autoMapHeaders("menu_items", ["Item Name", "Dish Name"]);
  const fields = Object.values(result.mapping);
  assert.equal(fields.length, new Set(fields).size);
});

test("the similarity of two headers is between 0 and 1", () => {
  assert.equal(config.similarity("item_name", "item_name"), 1);
  assert.ok(config.similarity("item", "items") > 0.5);
  assert.equal(config.similarity("", "item"), 0);
});

/* -------------------------------------------------------------------------- */
/* Template                                                                     */
/* -------------------------------------------------------------------------- */

test("the template of an entity carries a header and an example row", () => {
  const template = config.buildTemplate("menu_items");
  assert.ok(template.headers.includes("Item name"));
  assert.ok(template.headers.includes("Price"));
  assert.equal(template.rows.length, 1);
  assert.equal(template.rows[0].length, template.headers.length);
});

test("the template of every entity can be built", () => {
  for (const entity of config.listEntities()) {
    const template = config.buildTemplate(entity.key);
    assert.ok(template.headers.length > 0, `"${entity.key}" has an empty template`);
  }
});
