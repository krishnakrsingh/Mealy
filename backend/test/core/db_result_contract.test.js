"use strict";

const fs = require("fs");
const path = require("path");
const test = require("node:test");
const assert = require("node:assert/strict");

const services = path.resolve(__dirname, "../../src/services");
const discountSource = fs.readFileSync(path.join(services, "discount.service.js"), "utf8");
const purchaseSource = fs.readFileSync(path.join(services, "purchase.service.js"), "utf8");

/*
 * mysql2/promise resolves query() to [rows, fields]. These three real defects
 * were only visible against MySQL:
 *   - discount INSERT had 25 columns but 24 placeholders;
 *   - discount loadOrderLines selected a non-existent menu_items.category_id;
 *   - purchase.service locked rows with the whole tuple, so every PO status
 *     transition and goods receipt saw status === undefined.
 */
test("discount INSERT placeholder count matches its column list", () => {
  const insert = discountSource.match(
    /INSERT INTO discounts\s*\(([^)]+)\)\s*VALUES\s*\(([^)]+)\)/s
  );
  assert.ok(insert, "discount INSERT statement found");
  const columns = insert[1].split(",").map((part) => part.trim()).filter(Boolean);
  const placeholders = insert[2].split(",").map((part) => part.trim()).filter((p) => p === "?");
  assert.equal(placeholders.length, columns.length, "one placeholder per inserted column");
});

test("discount order-line query uses the real menu_items.category column", () => {
  assert.doesNotMatch(discountSource, /mi\.category_id/);
  assert.match(discountSource, /mi\.category AS category_id/);
});

test("purchase service always extracts the rows array from mysql2 results", () => {
  assert.doesNotMatch(purchaseSource, /const rows = await conn\.query/);
  assert.doesNotMatch(purchaseSource, /const poRows = await conn\.query/);
});
