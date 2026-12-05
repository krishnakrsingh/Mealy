"use strict";

const fs = require("fs");
const path = require("path");
const test = require("node:test");
const assert = require("node:assert/strict");

const source = fs.readFileSync(
  path.join(__dirname, "../../src/db/migrate.js"),
  "utf8"
);

/*
 * mysql2/promise resolves query() to [rows, fields]. Taking the tuple's first
 * element as the lock row made `acquired` always undefined, so every fresh
 * database reported "Another migration process holds the lock" and NO
 * migrations were applied. Lock the corrected shape in place.
 */
test("migration advisory locks read the row from the query result", () => {
  assert.match(source, /const \[migrateLockRows\] = await lockConn\.query/);
  assert.match(source, /const migrateLock = migrateLockRows\[0\]/);
  assert.match(source, /const \[schemaLockRows\] = await lockConn\.query/);
  assert.match(source, /const schemaLock = schemaLockRows\[0\]/);
  assert.doesNotMatch(source, /const \[migrateLock\] = await lockConn\.query/);
  assert.doesNotMatch(source, /const \[schemaLock\] = await lockConn\.query/);
});
