/**
 * The export engine: the CSV writer, the XLSX writer and the export plan.
 */

"use strict";

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");
const zlib = require("zlib");

const exportEngine = require("../../src/services/export_engine.service");

/* -------------------------------------------------------------------------- */
/* CSV                                                                          */
/* -------------------------------------------------------------------------- */

test("a CSV cell is escaped when it holds a comma", () => {
  assert.equal(exportEngine.csvCell("Paneer, spicy"), '"Paneer, spicy"');
});

test("a CSV cell is escaped when it holds a quote", () => {
  assert.equal(exportEngine.csvCell('He said "hi"'), '"He said ""hi"""');
});

test("a CSV cell is escaped when it holds a line break", () => {
  assert.equal(exportEngine.csvCell("a\nb"), '"a\nb"');
});

test("an empty CSV cell stays empty", () => {
  assert.equal(exportEngine.csvCell(null), "");
  assert.equal(exportEngine.csvCell(undefined), "");
});

test("a CSV document carries a header row and the data rows", () => {
  const columns = [
    { label: "Item name", column: "title" },
    { label: "Price", column: "price" },
  ];
  const rows = [
    { title: "Paneer Tikka", price: 250 },
    { title: "Dal, Makhani", price: 320 },
  ];

  const csv = exportEngine.buildCsv(columns, rows);
  const lines = csv.trim().split("\r\n");

  assert.equal(lines[0], "Item name,Price");
  assert.equal(lines[1], "Paneer Tikka,250");
  assert.equal(lines[2], '"Dal, Makhani",320');
});

/* -------------------------------------------------------------------------- */
/* XLSX                                                                         */
/* -------------------------------------------------------------------------- */

test("the spreadsheet is a ZIP container", () => {
  const buffer = exportEngine.buildXlsx("Menu", [{ label: "Item", column: "title" }], [
    { title: "Paneer" },
  ]);
  assert.ok(Buffer.isBuffer(buffer));
  assert.equal(buffer[0], 0x50);
  assert.equal(buffer[1], 0x4b);
});

test("the spreadsheet holds the sheet with the header and the rows", () => {
  const buffer = exportEngine.buildXlsx(
    "Menu",
    [
      { label: "Item name", column: "title" },
      { label: "Price", column: "price" },
    ],
    [{ title: "Paneer & Co", price: 250 }]
  );

  const entries = readZip(buffer);
  const sheet = entries["xl/worksheets/sheet1.xml"].toString("utf8");

  assert.ok(sheet.includes("Item name"));
  assert.ok(sheet.includes("Paneer &amp; Co"), "the value is XML escaped");
  assert.ok(sheet.includes("<v>250</v>"), "a number is written as a number");
  assert.ok(entries["xl/workbook.xml"].toString("utf8").includes('name="Menu"'));
});

test("the spreadsheet is readable by a ZIP reader", () => {
  const buffer = exportEngine.buildXlsx("Menu", [{ label: "Item", column: "title" }], [
    { title: "Paneer" },
  ]);
  const entries = readZip(buffer);

  assert.ok(entries["[Content_Types].xml"], "the content types are present");
  assert.ok(entries["_rels/.rels"], "the relations are present");
  assert.ok(entries["xl/_rels/workbook.xml.rels"], "the workbook relations are present");
  assert.ok(entries["xl/styles.xml"], "the styles are present");
});

test("the CRC of a buffer is the well known value", () => {
  // "123456789" -> 0xCBF43926
  assert.equal(exportEngine.crc32(Buffer.from("123456789")), 0xcbf43926);
});

test("the spreadsheet column letters are right", () => {
  assert.equal(exportEngine.columnLetters(0), "A");
  assert.equal(exportEngine.columnLetters(25), "Z");
  assert.equal(exportEngine.columnLetters(26), "AA");
  assert.equal(exportEngine.columnLetters(27), "AB");
});

/* -------------------------------------------------------------------------- */
/* Plan                                                                         */
/* -------------------------------------------------------------------------- */

test("the export plan of an entity is tenant scoped", () => {
  const plan = exportEngine.buildTenantExportPlan(42, "menu_items");
  assert.ok(plan.sql.includes("FROM menu_items"));
  assert.ok(plan.sql.includes("tenant_id = ?"));
  assert.deepEqual(plan.params, [42]);
});

test("the export plan applies the date filter", () => {
  const plan = exportEngine.buildTenantExportPlan(42, "orders", {
    from: "2026-01-01",
    to: "2026-12-31",
  });
  assert.ok(plan.sql.includes("date >= ?"));
  assert.ok(plan.sql.includes("date <= ?"));
  assert.deepEqual(plan.params, [42, "2026-01-01", "2026-12-31"]);
});

test("the date filter is ignored by an entity without a date column", () => {
  const plan = exportEngine.buildTenantExportPlan(42, "menu_items", {
    from: "2026-01-01",
  });
  assert.deepEqual(plan.params, [42]);
});

test("the export plan can be narrowed to a few columns", () => {
  const plan = exportEngine.buildTenantExportPlan(42, "menu_items", {
    columns: ["title", "price"],
  });
  assert.deepEqual(plan.columns.map((column) => column.field), ["title", "price"]);
  assert.ok(plan.sql.startsWith("SELECT title, price FROM"));
});

test("an unknown column is refused", () => {
  assert.throws(
    () => exportEngine.buildTenantExportPlan(42, "menu_items", { columns: ["nope"] }),
    /INVALID_EXPORT_COLUMNS|requested columns/
  );
});

test("an unknown entity is refused", () => {
  assert.throws(() => exportEngine.buildExportPlan("nope"), /IMPORT_ENTITY_NOT_FOUND|Unknown/);
});

test("a limit is always a safe integer", () => {
  assert.equal(exportEngine.safeInt("10", 50, 200), 10);
  assert.equal(exportEngine.safeInt("nope", 50, 200), 50);
  assert.equal(exportEngine.safeInt(9999, 50, 200), 200);
  assert.equal(exportEngine.safeInt(-5, 50, 200), 0);
});

/**
 * Read the entries of a ZIP archive (stored, no compression).
 * @param {Buffer} buffer
 * @returns {Object<string, Buffer>}
 */
function readZip(buffer) {
  const entries = {};

  let offset = 0;
  while (offset < buffer.length - 4) {
    if (buffer.readUInt32LE(offset) !== 0x04034b50) break;

    const method = buffer.readUInt16LE(offset + 8);
    const compressedSize = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const name = buffer.toString("utf8", offset + 30, offset + 30 + nameLength);
    const dataStart = offset + 30 + nameLength + extraLength;
    const data = buffer.subarray(dataStart, dataStart + compressedSize);

    entries[name] = method === 8 ? zlib.inflateRawSync(data) : Buffer.from(data);
    offset = dataStart + compressedSize;
  }

  return entries;
}
