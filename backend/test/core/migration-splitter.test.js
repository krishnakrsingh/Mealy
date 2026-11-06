/**
 * Migration statement splitter.
 *
 * The migration runner executes each statement with MySQL's
 * `multipleStatements` disabled, so the splitter has to break a file into
 * single statements itself. Real migrations pack guarded DDL such as
 * `PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;` onto one
 * line, which the old end-of-line splitter did not handle.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { splitStatements } = require("../../src/db/migrate.js");

test("several statements on one line are split apart", () => {
  const sql = "PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;";
  assert.deepEqual(splitStatements(sql), [
    "PREPARE stmt FROM @s",
    "EXECUTE stmt",
    "DEALLOCATE PREPARE stmt",
  ]);
});

test("a semicolon inside a string literal does not split", () => {
  const sql = "INSERT INTO t (v) VALUES ('a;b'); SELECT 1;";
  assert.deepEqual(splitStatements(sql), [
    "INSERT INTO t (v) VALUES ('a;b')",
    "SELECT 1",
  ]);
});

test("a semicolon inside a quoted identifier does not split", () => {
  const sql = "SELECT `a;b` FROM t;";
  assert.deepEqual(splitStatements(sql), ["SELECT `a;b` FROM t"]);
});

test("line comments are removed without splitting on their semicolons", () => {
  const sql = [
    "-- this ; is not a statement",
    "SELECT 1; -- trailing ; comment",
    "SELECT 2;",
  ].join("\n");
  assert.deepEqual(splitStatements(sql), ["SELECT 1", "SELECT 2"]);
});

test("block comments are removed", () => {
  const sql = "/* one ; two */ SELECT 1;";
  assert.deepEqual(splitStatements(sql), ["SELECT 1"]);
});

test("a doubled quote is an escaped quote, not the end of the literal", () => {
  const sql = "INSERT INTO t (v) VALUES ('it''s; fine'); SELECT 1;";
  assert.deepEqual(splitStatements(sql), [
    "INSERT INTO t (v) VALUES ('it''s; fine')",
    "SELECT 1",
  ]);
});

test("every shipped migration splits into non-empty statements", () => {
  const fs = require("fs");
  const path = require("path");
  const dir = path.resolve(__dirname, "..", "..", "migrations");
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".sql"))) {
    const statements = splitStatements(fs.readFileSync(path.join(dir, file), "utf8"));
    for (const statement of statements) {
      assert.ok(statement.trim().length > 0, `${file} produced an empty statement`);
    }
  }
});
