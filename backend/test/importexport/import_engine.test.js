/**
 * Smoke tests for import_engine service (name-matched coverage).
 *
 * DB-free: exercises the pure pipeline (detect/parse/normalise),
 * the entity registry helpers, and the engine's pure helpers
 * (validateRow, normaliseMapping, keyValues, toPersistenceValues,
 * resolveMapping) with handcrafted fixtures. DB-backed flows
 * (jobs, upserts) are covered by import_pipeline / import_upsert.
 */

process.env.NODE_ENV = "test";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const pipeline = require("../../src/services/import/pipeline");
const config = require("../../src/services/import_config.service");
const engine = require("../../src/services/import_engine.service");

const SAMPLE_ENTITY = {
  key: "sample_items",
  label: "Sample items",
  table: "sample_items",
  labelColumn: "name",
  upsertKey: ["name"],
  columns: [
    { field: "name", column: "name", label: "Name", type: "string", required: true, maxLength: 255 },
    { field: "price", column: "price", label: "Price", type: "money", required: true },
    { field: "active", column: "is_active", label: "Active", type: "bool" },
    { field: "created", column: "created_at", label: "Created", type: "date" },
    { field: "qty", column: "qty", label: "Qty", type: "integer", min: 0 },
    { field: "status", column: "status", label: "Status", type: "enum", options: ["on", "off"] },
    { field: "id", column: "id", label: "ID", type: "integer", readOnly: true },
  ],
};

test("pipeline exposes detect, parse and normalise helpers", () => {
  for (const fn of ["detectFormat", "parseDelimited", "normaliseValue", "normaliseDate", "normaliseTime"]) {
    assert.equal(typeof pipeline[fn], "function", `pipeline.${fn} should be a function`);
  }
});

test("engine exposes pure helpers and job constants", () => {
  for (const fn of ["validateRow", "normaliseMapping", "keyValues", "toPersistenceValues", "resolveMapping", "parseSource", "autoMapHeaders"]) {
    assert.equal(typeof engine[fn], "function", `engine.${fn} should be a function`);
  }
  assert.equal(engine.IMPORT_JOB_NAME, "import.jobs");
  assert.equal(engine.MAX_SYNC_ROWS, 5000);
  assert.equal(engine.MAX_JOB_ROWS, 20000);
});

test("detectFormat picks csv vs tsv and xlsx by content/name", () => {
  assert.deepEqual(pipeline.detectFormat("a,b\n1,2", "x.csv"), { format: "csv", delimiter: "," });
  assert.deepEqual(pipeline.detectFormat("a\tb\n1\t2", "x.tsv"), { format: "tsv", delimiter: "\t" });
  assert.equal(pipeline.detectFormat(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00]), "x").format, "xlsx");
  assert.equal(pipeline.detectFormat("a,b", "sheet.xlsx").format, "xlsx");
});

test("parseDelimited handles quoted cells and trims headers", () => {
  const { headers, rows } = pipeline.parseDelimited('name,note\n"Acme, Inc","line1"\nSolo,plain');
  assert.deepEqual(headers, ["name", "note"]);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], ["Acme, Inc", "line1"]);
  assert.deepEqual(pipeline.parseDelimited(""), { headers: [], rows: [] });
});

test("normaliseValue normalises each column type", () => {
  assert.deepEqual(
    pipeline.normaliseValue("hello", { type: "string", label: "Name" }),
    { value: "hello", error: null, warning: null }
  );
  assert.equal(pipeline.normaliseValue("not-an-email", { type: "email", label: "E" }).error, "must be a valid e-mail address");
  assert.equal(pipeline.normaliseValue("1,234.50", { type: "money", label: "P" }).value, 1234.5);
  assert.equal(pipeline.normaliseValue("yes", { type: "bool", label: "A" }).value, true);
  assert.equal(pipeline.normaliseValue("abc", { type: "number", label: "N" }).error, "must be a number");
  assert.equal(pipeline.normaliseValue("", { type: "bool", label: "A", default: true }).value, true);
});

test("normaliseDate and normaliseTime accept common shapes", () => {
  assert.equal(pipeline.normaliseDate("01/02/2026"), "2026-02-01");
  assert.equal(pipeline.normaliseDate("2026-03-04"), "2026-03-04");
  assert.equal(pipeline.normaliseTime("9:05"), "09:05:00");
  assert.equal(pipeline.normaliseTime("25:99"), null);
});

test("validateRow flags missing required fields and skips readOnly", () => {
  const missing = engine.validateRow({ price: 100 }, SAMPLE_ENTITY);
  assert.equal(missing.errors.length, 1);
  assert.equal(missing.errors[0].field, "name");

  const ok = engine.validateRow({ name: "x", price: 100 }, SAMPLE_ENTITY);
  assert.deepEqual(ok.errors, []);

  const badEnum = engine.validateRow({ name: "x", price: 10, status: "maybe" }, SAMPLE_ENTITY);
  assert.ok(badEnum.errors.some((e) => e.field === "status"));
});

test("normaliseMapping inverts field:header mappings", () => {
  assert.deepEqual(engine.normaliseMapping({ name: "Item Name" }, SAMPLE_ENTITY), { "Item Name": "name" });
  assert.deepEqual(engine.normaliseMapping({ "Item Name": "name" }, SAMPLE_ENTITY), { "Item Name": "name" });
  assert.deepEqual(engine.normaliseMapping({}, SAMPLE_ENTITY), {});
});

test("keyValues and toPersistenceValues map fields to columns", () => {
  assert.deepEqual(engine.keyValues(SAMPLE_ENTITY, { name: "Burger", price: 100 }), { name: "Burger" });
  const out = engine.toPersistenceValues(SAMPLE_ENTITY, { name: "Burger", price: 100, qty: 2 }, { currency: "INR" });
  assert.equal(out.name, "Burger");
  assert.equal(out.price, 100);
  assert.equal("id" in out, false, "readOnly columns are never persisted");
});

test("resolveMapping prefers the caller mapping, else auto-maps", async () => {
  const explicit = { "Column A": "name" };
  assert.deepEqual(engine.resolveMapping(SAMPLE_ENTITY, explicit, ["Column A"]), explicit);
  assert.deepEqual(engine.resolveMapping(SAMPLE_ENTITY, {}, []), {});
  const categories = config.getEntity("categories");
  const auto = engine.resolveMapping(categories, {}, ["Category name"]);
  assert.equal(auto["Category name"], "title");
});

test("parseSource passes through pre-parsed tables as json", () => {
  const out = engine.parseSource({ headers: ["a"], rows: [["1"]] });
  assert.deepEqual(out, { headers: ["a"], rows: [["1"]], format: "json" });
});

test("registry lists entities and throws for unknown keys", () => {
  const list = config.listEntities();
  assert.ok(Array.isArray(list) && list.length > 5);
  assert.ok(list.some((e) => e.key === "menu_items"));
  const entity = config.getEntity("menu_items");
  assert.equal(entity.table, "menu_items");
  assert.throws(() => config.getEntity("nope"), (error) => error.code === "IMPORT_ENTITY_NOT_FOUND");
  assert.equal(config.findEntity("nope"), null);
});

test("autoMapHeaders proposes a mapping for known headers", () => {
  const { mapping } = config.autoMapHeaders("menu_items", ["Item name", "Price"]);
  assert.equal(mapping["Item name"], "title");
  assert.equal(mapping.Price, "price");
});

test("buildTemplate returns headers and an example row", () => {
  const { headers, rows, entity } = config.buildTemplate("categories");
  assert.equal(entity.key, "categories");
  assert.ok(headers.includes("Category name"));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].length, headers.length);
});
