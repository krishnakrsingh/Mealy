#!/usr/bin/env node
/**
 * Migration order check (CI).
 *
 * Verifies the migration directory without touching a database:
 *   - every filename follows `YYYY_MM_DD_NNN_snake_case.sql`
 *   - the numeric prefix is unique
 *   - the files are applied in filename order
 *   - no file sorts before an already-applied migration (when the applied
 *     set is known through `RESTROPRO_APPLIED_MIGRATIONS`)
 *
 * The database-backed variant lives in `src/db/migrate.js --validate-order`
 * and runs during deployment.
 *
 * Usage:
 *   node scripts/check-migration-order.js
 */

"use strict";

const path = require("path");

try {
  require("dotenv").config({ path: path.join(__dirname, "..", ".env") });
} catch (_) {}

const { validateMigrationOrder, listMigrationFilesSync } = require("../src/db/migrate.js");

const NAME_RE = /^\d{4}_\d{2}_\d{2}_\d{3}_[a-z0-9_]+\.sql$/;

function main() {
  const files = listMigrationFilesSync();
  const problems = [];

  if (!files.length) {
    console.error("No migration files found.");
    process.exit(1);
  }

  const prefixes = new Map();
  for (const file of files) {
    if (!NAME_RE.test(file)) {
      problems.push(`${file}: filename must be YYYY_MM_DD_NNN_snake_case.sql`);
    }
    const prefix = file.slice(0, 16);
    if (prefixes.has(prefix)) {
      problems.push(`${file}: duplicate numeric prefix "${prefix}" (also ${prefixes.get(prefix)})`);
    }
    prefixes.set(prefix, file);
  }

  const sorted = [...files].sort();
  if (JSON.stringify(files) !== JSON.stringify(sorted)) {
    problems.push("The migration files are not in filename order.");
  }

  // The applied set can be injected by the deployment pipeline.
  const applied = String(process.env.RESTROPRO_APPLIED_MIGRATIONS || "")
    .split(",")
    .map((f) => f.trim())
    .filter(Boolean);

  const order = validateMigrationOrder(applied, files);
  if (!order.ok) {
    for (const violation of order.violations) {
      problems.push(`${violation.file}: ${violation.reason}`);
    }
  }

  if (problems.length) {
    console.error("Migration order check FAILED:");
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }

  console.log(`Migration order OK — ${files.length} migration(s) checked.`);
}

main();
