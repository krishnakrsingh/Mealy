/**
 * Migration order and naming.
 *
 * Migrations are applied in filename order. Adding a file that sorts BEFORE an
 * already-applied migration silently breaks the intended order, so the runner
 * refuses to start in that situation and the CI check fails.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const {
  validateMigrationOrder,
  listMigrationFilesSync,
} = require("../../src/db/migrate.js");

test("a new migration that sorts before an applied one is rejected", () => {
  const files = [
    "2026_10_22_001_core.sql",
    "2026_10_22_002_billing.sql",
    "2026_10_22_003_kitchen.sql",
  ];

  // Nothing applied yet — nothing to violate.
  assert.equal(validateMigrationOrder([], files).ok, true);

  // 001 and 002 are applied: a new file that sorts before them is a violation.
  const result = validateMigrationOrder(
    ["2026_10_22_001_core.sql", "2026_10_22_002_billing.sql"],
    files
  );
  assert.equal(result.ok, true, "the applied files themselves must not be violations");

  const withLate = validateMigrationOrder(
    ["2026_10_22_002_billing.sql"],
    ["2026_10_22_001_core.sql", "2026_10_22_002_billing.sql"]
  );
  assert.equal(withLate.ok, false);
  assert.equal(withLate.violations.length, 1);
  assert.equal(withLate.violations[0].file, "2026_10_22_001_core.sql");
});

test("a migration that sorts after everything applied is accepted", () => {
  const files = ["2026_10_22_001_a.sql", "2026_10_22_002_b.sql", "2026_10_22_003_c.sql"];
  const result = validateMigrationOrder(["2026_10_22_001_a.sql"], files);
  assert.equal(result.ok, true);
  assert.deepEqual(result.violations, []);
});

test("the shipped migrations are numbered and ordered consistently", () => {
  const files = listMigrationFilesSync();
  assert.ok(files.length > 0, "expected migration files");

  const names = new Set();
  const prefixes = new Set();

  for (const file of files) {
    assert.match(
      file,
      /^\d{4}_\d{2}_\d{2}_\d{3}_[a-z0-9_]+\.sql$/,
      `migration filename "${file}" must be YYYY_MM_DD_NNN_snake_case.sql`
    );
    names.add(file);

    const prefix = file.slice(0, 16);
    assert.ok(
      !prefixes.has(prefix),
      `duplicate migration prefix "${prefix}" — the numeric prefix must be unique`
    );
    prefixes.add(prefix);
  }

  // The files on disk must be sorted the way the runner applies them.
  const sorted = [...files].sort();
  assert.deepEqual(files, sorted);
});

test("the shipped migrations do not violate their own order", () => {
  const files = listMigrationFilesSync();
  // Nothing applied: trivially fine.
  assert.equal(validateMigrationOrder([], files).ok, true);
  // Everything applied: also fine.
  assert.equal(validateMigrationOrder(files, files).ok, true);
});

test("every migration is recorded in schema_migrations when applied", () => {
  const migrateSource = fs.readFileSync(
    path.join(__dirname, "..", "..", "src", "db", "migrate.js"),
    "utf8"
  );
  assert.match(
    migrateSource,
    /INSERT INTO schema_migrations \(filename\) VALUES \(\?\)/,
    "the runner must record the applied migration filename"
  );
});
