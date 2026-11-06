/**
 * Queries must match the schema the migrations actually create.
 *
 * The legacy dump was the schema for years, so a few queries quietly relied on
 * columns that never made it into `backend/migrations`. On a clean database
 * those endpoints return 500 while the test suite stays green, because most
 * tests stub the database. These assertions pin the three that were found by
 * booting the real app against a freshly migrated MySQL 8.4.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const BACKEND = path.resolve(__dirname, "..", "..");

function read(rel) {
  return fs.readFileSync(path.join(BACKEND, rel), "utf8");
}

test("the dashboard reads invoice payment state from invoices.status", () => {
  const source = read("src/services/dashboard.service.js");
  const fn = source.slice(
    source.indexOf("async function getOutstandingAmountsDB"),
    source.indexOf("async function", source.indexOf("async function getOutstandingAmountsDB") + 10)
  );
  assert.ok(fn.includes("status IN ('open', 'partially_paid')"));
  assert.equal(
    fn.includes("payment_status"),
    false,
    "invoices has no payment_status column; status already carries open/paid/partially_paid"
  );
});

test("the reservation list qualifies status, which store_tables also has", () => {
  const source = read("src/services/reservation.service.js");
  const sql = source.slice(source.indexOf("SELECT r.id, r.customer_id"), source.indexOf("WHERE ${filter}"));
  assert.match(sql, /\br\.status\b/);
  assert.match(sql, /\br\.notes\b/);
  assert.doesNotMatch(sql, /(^|[\s,])status([\s,])/m, "bare status is ambiguous after the table join");
});

test("the table list only selects columns store_tables actually has", () => {
  const source = read("src/services/table.service.js");
  const columns = source.slice(source.indexOf("const TABLE_COLUMNS"), source.indexOf("`;", source.indexOf("const TABLE_COLUMNS")));
  assert.equal(columns.includes("created_at"), false, "store_tables has no created_at column");
});
