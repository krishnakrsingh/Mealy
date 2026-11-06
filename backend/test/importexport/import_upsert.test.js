process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";
/**
 * The import of the reviewed rows.
 *
 * The persistence layer is injected, so the tests run against an in-memory
 * store: no database is needed and the behaviour of the engine is what is
 * actually verified.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const engine = require("../../src/services/import_engine.service");
const config = require("../../src/services/import_config.service");

/**
 * An in-memory implementation of the store interface of the engine.
 * @returns {object}
 */
function createMemoryStore() {
  const rows = [];
  let nextId = 1;

  const matches = (row, key) =>
    Object.keys(key).every((column) => String(row[column]) === String(key[column]));

  return {
    rows,
    async findByKey(entity, key) {
      return rows.find((row) => matches(row, key)) || null;
    },
    async insert(entity, values) {
      const row = { ...values, id: nextId };
      nextId += 1;
      rows.push(row);
      return { id: row.id };
    },
    async update(entity, key, values) {
      const row = rows.find((item) => matches(item, key));
      if (row) Object.assign(row, values);
    },
  };
}

/** A lookup that knows one category. */
const fakeLookup = async (request) => {
  if (request.entity === "categories" && String(request.value).toLowerCase() === "starters") {
    return { id: 7 };
  }
  return null;
};

/**
 * Review a menu item file.
 * @param {string[][]} rows
 * @returns {Promise<object>}
 */
function reviewItems(rows) {
  return engine.reviewRows({
    entity: config.getEntity("menu_items"),
    mapping: { "Item Name": "title", Price: "price", Category: "category" },
    headers: ["Item Name", "Price", "Category"],
    rows,
    lookup: fakeLookup,
  });
}

test("a broken row does not stop the good rows, and it is reported", async () => {
  const store = createMemoryStore();
  const review = await reviewItems([
    ["Paneer Tikka", "250", "Starters"],
    ["Broken", "not a price", "Starters"],
    ["Dal Makhani", "320", "Starters"],
  ]);

  const outcome = await engine.applyImport({
    tenantId: 1,
    entity: config.getEntity("menu_items"),
    rows: review.rows,
    mode: "upsert",
    store,
  });

  assert.equal(store.rows.length, 2, "the two good rows are imported");
  assert.equal(outcome.created, 2);
  assert.equal(outcome.failed, 1, "the broken row is reported, not dropped");

  const failed = outcome.results.find((result) => result.action === "failed");
  assert.ok(failed, "the outcome names the failed row");
  assert.equal(failed.index, 2, "the failed row keeps its line number");
  assert.match(failed.reason, /must be an amount/);
});

test("the review reports the field and the reason of every broken row", async () => {
  const review = await reviewItems([
    ["", "250", "Starters"],
    ["Paneer", "abc", "Starters"],
    ["Paneer", "250", "Nowhere"],
  ]);

  assert.equal(review.summary.errors, 3);
  assert.equal(review.rows[0].errors[0].field, "title");
  assert.match(review.rows[1].errors[0].message, /must be an amount/);
  assert.equal(review.rows[2].errors[0].field, "category");
  assert.match(review.rows[2].errors[0].message, /was not found/);
});

test("an upsert is idempotent: the same file twice does not duplicate a row", async () => {
  const store = createMemoryStore();
  const entity = config.getEntity("menu_items");
  const rows = [
    ["Paneer Tikka", "250", "Starters"],
    ["Dal Makhani", "320", "Starters"],
  ];

  const first = await reviewItems(rows);
  await engine.applyImport({ tenantId: 1, entity, rows: first.rows, mode: "upsert", store });
  assert.equal(store.rows.length, 2);

  const second = await reviewItems(rows);
  const outcome = await engine.applyImport({
    tenantId: 1,
    entity,
    rows: second.rows,
    mode: "upsert",
    store,
  });

  assert.equal(store.rows.length, 2, "the second run does not duplicate the rows");
  assert.equal(outcome.created, 0);
  assert.equal(outcome.updated, 2);
  assert.equal(outcome.skipped, 0);
});

test("the create mode skips a row that already exists", async () => {
  const store = createMemoryStore();
  const entity = config.getEntity("menu_items");

  const review = await reviewItems([["Paneer Tikka", "250", "Starters"]]);
  await engine.applyImport({ tenantId: 1, entity, rows: review.rows, mode: "create", store });

  const again = await reviewItems([["Paneer Tikka", "999", "Starters"]]);
  const outcome = await engine.applyImport({
    tenantId: 1,
    entity,
    rows: again.rows,
    mode: "create",
    store,
  });

  assert.equal(outcome.created, 0);
  assert.equal(outcome.skipped, 1);
  assert.equal(store.rows.length, 1);
  assert.equal(Number(store.rows[0].price), 250, "the existing row is untouched");
});

test("the update mode skips a row that does not exist", async () => {
  const store = createMemoryStore();
  const entity = config.getEntity("menu_items");

  const review = await reviewItems([["Paneer Tikka", "250", "Starters"]]);
  const outcome = await engine.applyImport({
    tenantId: 1,
    entity,
    rows: review.rows,
    mode: "update",
    store,
  });

  assert.equal(outcome.created, 0);
  assert.equal(outcome.updated, 0);
  assert.equal(outcome.skipped, 1);
  assert.equal(store.rows.length, 0);
});

test("the update mode changes an existing row", async () => {
  const store = createMemoryStore();
  const entity = config.getEntity("menu_items");

  const first = await reviewItems([["Paneer Tikka", "250", "Starters"]]);
  await engine.applyImport({ tenantId: 1, entity, rows: first.rows, mode: "upsert", store });

  const second = await reviewItems([["Paneer Tikka", "275", "Starters"]]);
  const outcome = await engine.applyImport({
    tenantId: 1,
    entity,
    rows: second.rows,
    mode: "upsert",
    store,
  });

  assert.equal(outcome.updated, 1);
  assert.equal(store.rows.length, 1);
  assert.equal(Number(store.rows[0].price), 275);
});

test("a dry run imports nothing", async () => {
  const store = createMemoryStore();
  const entity = config.getEntity("menu_items");

  const review = await reviewItems([["Paneer Tikka", "250", "Starters"]]);
  const outcome = await engine.applyImport({
    tenantId: 1,
    entity,
    rows: review.rows,
    mode: "upsert",
    store,
    dryRun: true,
  });

  assert.equal(store.rows.length, 0, "nothing is written during a dry run");
  assert.equal(outcome.created, 0);
  assert.equal(outcome.results[0].action, "would-create");
});

test("the money of a row is converted at the persistence boundary", async () => {
  const store = createMemoryStore();
  const entity = config.getEntity("menu_items");

  const review = await reviewItems([["Paneer Tikka", "249.50", "Starters"]]);
  await engine.applyImport({ tenantId: 1, entity, rows: review.rows, mode: "upsert", store });

  assert.equal(Number(store.rows[0].price), 249.5);
});

test("the values written to the database use the column names of the entity", async () => {
  const store = createMemoryStore();
  const entity = config.getEntity("menu_items");

  const review = await reviewItems([["Paneer Tikka", "250", "Starters"]]);
  await engine.applyImport({ tenantId: 1, entity, rows: review.rows, mode: "upsert", store });

  const row = store.rows[0];
  assert.equal(row.title, "Paneer Tikka");
  assert.equal(row.category, 7, "the category is stored as the resolved id");
  assert.ok(!("price_minor" in row), "the money is stored in the decimal column");
});
