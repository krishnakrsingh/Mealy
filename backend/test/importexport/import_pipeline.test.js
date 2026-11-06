process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";
/**
 * The import pipeline.
 *
 * Every step of the pipeline is a pure function, so it can be exercised with a
 * fake source (a string or a table) and a fake lookup (no database).
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const engine = require("../../src/services/import_engine.service");
const config = require("../../src/services/import_config.service");

/** A lookup that knows about one category. */
const fakeLookup = async (request) => {
  if (request.entity === "categories") {
    const value = String(request.value).toLowerCase();
    if (value === "starters") return { id: 7 };
    if (value === "mains") return { id: 9 };
  }
  return null;
};

/* -------------------------------------------------------------------------- */
/* detect                                                                       */
/* -------------------------------------------------------------------------- */

test("detect recognises a CSV file", () => {
  const detected = engine.detectFormat("name,price\nPaneer,250\n", "menu.csv");
  assert.equal(detected.format, "csv");
  assert.equal(detected.delimiter, ",");
});

test("detect recognises a TSV file", () => {
  const detected = engine.detectFormat("name\tprice\nPaneer\t250\n", "menu.tsv");
  assert.equal(detected.format, "tsv");
  assert.equal(detected.delimiter, "\t");
});

test("detect sniffs a tab separated file without an extension", () => {
  const detected = engine.detectFormat("name\tprice\nPaneer\t250\n", "menu");
  assert.equal(detected.format, "tsv");
});

test("detect recognises a spreadsheet by its zip signature", () => {
  const zip = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]);
  assert.equal(engine.detectFormat(zip, "menu").format, "xlsx");
});

test("detect recognises a spreadsheet by its name", () => {
  assert.equal(engine.detectFormat("whatever", "menu.xlsx").format, "xlsx");
});

/* -------------------------------------------------------------------------- */
/* parse                                                                        */
/* -------------------------------------------------------------------------- */

test("parse reads the headers and the rows of a CSV", () => {
  const parsed = engine.parseDelimited("name,price\nPaneer Tikka,250.50\nDal Makhani,320\n");
  assert.deepEqual(parsed.headers, ["name", "price"]);
  assert.equal(parsed.rows.length, 2);
  assert.deepEqual(parsed.rows[0], ["Paneer Tikka", "250.50"]);
});

test("parse keeps a quoted comma inside a cell", () => {
  const parsed = engine.parseDelimited('name,description\nPaneer,"Hot, spicy"\n');
  assert.deepEqual(parsed.rows[0], ["Paneer", "Hot, spicy"]);
});

test("parse unescapes a doubled quote", () => {
  const parsed = engine.parseDelimited('name\n"He said ""hi"""\n');
  assert.deepEqual(parsed.rows[0], ['He said "hi"']);
});

test("parse ignores the empty lines", () => {
  const parsed = engine.parseDelimited("name,price\n\nPaneer,250\n\n");
  assert.equal(parsed.rows.length, 1);
});

test("parse pads a short row with empty cells", () => {
  const parsed = engine.parseDelimited("name,price\nPaneer\n");
  assert.deepEqual(parsed.rows[0], ["Paneer", ""]);
});

/* -------------------------------------------------------------------------- */
/* normalise                                                                    */
/* -------------------------------------------------------------------------- */

test("normalise trims a string and reports a truncation", () => {
  const column = { field: "title", label: "Title", type: "string", maxLength: 5 };
  const result = engine.normaliseValue("  Paneer Tikka  ", column);
  assert.equal(result.value, "Panee");
  assert.equal(result.error, null);
  assert.match(result.warning, /shortened/);
});

test("normalise converts a money amount without float drift", () => {
  const column = { field: "price", label: "Price", type: "money" };
  const result = engine.normaliseValue("249.50", column, { currency: "INR" });
  assert.equal(result.value, 249.5);
  const rounded = engine.normaliseValue("0.1", column, { currency: "INR" });
  assert.equal(rounded.value, 0.1);
  const third = engine.normaliseValue("10.005", column, { currency: "INR" });
  assert.equal(third.value, 10.01);
});

test("normalise rejects an amount that is not a number", () => {
  const column = { field: "price", label: "Price", type: "money" };
  const result = engine.normaliseValue("abc", column);
  assert.match(result.error, /must be an amount/);
});

test("normalise reads the common boolean spellings", () => {
  const column = { field: "is_enabled", label: "Enabled", type: "bool" };
  assert.equal(engine.normaliseValue("Yes", column).value, true);
  assert.equal(engine.normaliseValue("0", column).value, false);
  assert.match(engine.normaliseValue("maybe", column).error, /true or false/);
});

test("normalise reads the common date formats", () => {
  const column = { field: "date", label: "Date", type: "date" };
  assert.equal(engine.normaliseValue("2026-10-22", column).value, "2026-10-22");
  assert.equal(engine.normaliseValue("22/10/2026", column).value, "2026-10-22");
  assert.equal(engine.normaliseValue("22-10-2026", column).value, "2026-10-22");
  assert.match(engine.normaliseValue("not a date", column).error, /date/);
});

test("normalise reads a timestamp", () => {
  const column = { field: "date", label: "Date", type: "datetime" };
  assert.equal(engine.normaliseValue("2026-10-22 18:30:00", column).value, "2026-10-22 18:30:00");
  assert.equal(engine.normaliseValue("2026-10-22T18:30", column).value, "2026-10-22 18:30:00");
});

test("normalise matches an enum ignoring the case and reports it", () => {
  const column = { field: "type", label: "Type", type: "enum", options: ["cash", "card"] };
  const result = engine.normaliseValue("CARD", column);
  assert.equal(result.value, "card");
  assert.match(result.warning, /case/);
  assert.match(engine.normaliseValue("cheque", column).error, /must be one of/);
});

test("normalise validates an e-mail address", () => {
  const column = { field: "email", label: "E-mail", type: "email" };
  assert.equal(engine.normaliseValue(" Nancy@Example.com ", column).value, "nancy@example.com");
  assert.match(engine.normaliseValue("nope", column).error, /e-mail/);
});

/* -------------------------------------------------------------------------- */
/* validate                                                                     */
/* -------------------------------------------------------------------------- */

test("validate reports a missing required value", () => {
  const entity = config.getEntity("menu_items");
  const result = engine.validateRow({ title: null, price: 10 }, entity);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].field, "title");
});

/* -------------------------------------------------------------------------- */
/* resolve                                                                      */
/* -------------------------------------------------------------------------- */

test("resolve turns a label into the id of the referenced row", async () => {
  const entity = config.getEntity("menu_items");
  const result = await engine.resolveRowRefs(
    { title: "Paneer Tikka", price: 250, category: "Starters" },
    entity,
    fakeLookup
  );
  assert.equal(result.values.category, 7);
  assert.equal(result.labels.category, "Starters");
  assert.equal(result.errors.length, 0);
});

test("resolve reports a label that does not exist", async () => {
  const entity = config.getEntity("menu_items");
  const result = await engine.resolveRowRefs(
    { title: "Paneer Tikka", price: 250, category: "Desserts" },
    entity,
    fakeLookup
  );
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0].message, /was not found/);
});

/* -------------------------------------------------------------------------- */
/* review                                                                       */
/* -------------------------------------------------------------------------- */

test("review classifies every row as valid, warning or error", async () => {
  const entity = config.getEntity("menu_items");
  const headers = ["Item Name", "Price", "Category"];
  const rows = [
    ["Paneer Tikka", "250", "Starters"],
    ["Dal Makhani", "not a price", "Mains"],
    ["Missing price", "", "Mains"],
  ];

  const review = await engine.reviewRows({
    entity,
    mapping: { "Item Name": "title", Price: "price", Category: "category" },
    headers,
    rows,
    lookup: fakeLookup,
  });

  assert.equal(review.summary.total, 3);
  assert.equal(review.summary.valid, 1);
  assert.equal(review.summary.errors, 2);
  assert.equal(review.summary.importable, 1);

  assert.equal(review.rows[0].status, "valid");
  assert.equal(review.rows[1].status, "error");
  assert.equal(review.rows[2].status, "error");
  assert.equal(review.rows[2].errors[0].field, "price");
});

test("review accepts a mapping that is written the other way round", async () => {
  const entity = config.getEntity("menu_items");
  const review = await engine.reviewRows({
    entity,
    mapping: { title: "Item Name", price: "Price" },
    headers: ["Item Name", "Price"],
    rows: [["Paneer Tikka", "250"]],
    lookup: fakeLookup,
  });

  assert.equal(review.rows[0].status, "valid");
  assert.equal(review.rows[0].values.title, "Paneer Tikka");
});

test("review skips a column that is not mapped", async () => {
  const entity = config.getEntity("menu_items");
  const review = await engine.reviewRows({
    entity,
    mapping: { title: "Item Name" },
    headers: ["Item Name", "Price"],
    rows: [["Paneer Tikka", "250"]],
    lookup: fakeLookup,
  });

  // The price is required, so the row is an error — but it is the *price* that
  // is missing, not a broken mapping.
  assert.equal(review.rows[0].status, "error");
  assert.equal(review.rows[0].errors[0].field, "price");
});

test("a file without a mapping is mapped by the auto-mapper", () => {
  const entity = config.getEntity("menu_items");
  const mapping = engine.resolveMapping(entity, {}, ["Item Name", "Price"]);
  assert.equal(mapping["Item Name"], "title");
  assert.equal(mapping["Price"], "price");
});

test("a mapping of the request wins over the auto-mapper", () => {
  const entity = config.getEntity("menu_items");
  const mapping = engine.resolveMapping(entity, { "Item Name": "description" }, ["Item Name"]);
  assert.equal(mapping["Item Name"], "description");
});
