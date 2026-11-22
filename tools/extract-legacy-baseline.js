/**
 * Generate backend/migrations/2026_10_22_000_legacy_core.sql from the legacy
 * dump.
 *
 * The migration chain assumes the 33 legacy tables exist: every later file
 * ALTERs them. Historically they were created by `restropro_saas.sql`, which
 * docker-compose loaded as the init schema. That made the dump and the
 * migrations two competing sources of truth.
 *
 * The baseline copies ONLY the table definitions, normalised to the
 * migrations' conventions:
 *   - CREATE TABLE IF NOT EXISTS, so the file is replayable
 *   - utf8mb4_unicode_ci, so string FKs match the tables the migrations create
 *   - no AUTO_INCREMENT seed values
 *
 * Foreign keys are kept; the file disables FK checks while it runs, because
 * the dump's table order is not dependency order.
 *
 * Usage: node tools/extract-legacy-baseline.js
 */

"use strict";

const fs = require("fs");
const path = require("path");

const BACKEND = path.resolve(__dirname, "..", "backend");
// backend/restropro_saas.sql is now a comment-only deprecation stub. The legacy
// DDL is preserved in this archived copy of the original mysqldump.
const DUMP = path.resolve(__dirname, "..", "archive", "legacy-schema", "restropro_saas.sql");
const MIGRATIONS = path.join(BACKEND, "migrations");
const OUT = path.join(MIGRATIONS, "2026_10_22_000_legacy_core.sql");
const BASELINE_NAME = path.basename(OUT);

const TABLE_RE = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`([A-Za-z0-9_]+)`/gi;

/** Every table a migration (other than the baseline) already creates. */
function tablesCreatedByMigrations() {
  const set = new Set();
  for (const file of fs.readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql"))) {
    if (file === BASELINE_NAME) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS, file), "utf8");
    for (const match of sql.matchAll(TABLE_RE)) set.add(match[1].toLowerCase());
  }
  return set;
}

/**
 * Pull one `CREATE TABLE ... (...);` block out of the dump.
 *
 * @param {string} sql
 * @param {number} start index of the CREATE token
 * @returns {string|null}
 */
function readCreateBlock(sql, start) {
  const open = sql.indexOf("(", start);
  if (open === -1) return null;

  let depth = 0;
  let quote = null;
  for (let i = open; i < sql.length; i += 1) {
    const ch = sql[i];

    if (quote) {
      if (ch === "\\") {
        i += 1; // skip the escaped character
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "(") depth += 1;
    if (ch === ")") {
      depth -= 1;
      if (depth === 0) {
        const end = sql.indexOf(";", i);
        if (end === -1) return null;
        return sql.slice(start, end + 1);
      }
    }
  }
  return null;
}

function normalise(block) {
  return block
    .replace(/CREATE\s+TABLE\s+`/i, "CREATE TABLE IF NOT EXISTS `")
    .replace(/utf8mb4_0900_ai_ci/g, "utf8mb4_unicode_ci")
    .replace(/\s+AUTO_INCREMENT=\d+/g, "");
}

function main() {
  const dump = fs.readFileSync(DUMP, "utf8");
  const alreadyCreated = tablesCreatedByMigrations();

  const blocks = [];
  const seen = new Set();

  for (const match of dump.matchAll(/CREATE\s+TABLE\s+`([A-Za-z0-9_]+)`/gi)) {
    const table = match[1];
    const lower = table.toLowerCase();
    if (alreadyCreated.has(lower) || seen.has(lower)) continue;

    const block = readCreateBlock(dump, match.index);
    if (!block) throw new Error(`Could not read the CREATE TABLE block for ${table}`);

    seen.add(lower);
    blocks.push({ table, sql: normalise(block) });
  }

  if (!blocks.length) throw new Error("No legacy tables found; is the dump already covered?");

  const header = `-- ============================================================================
-- 000 - Legacy core baseline.
--
-- The 33 tables the rest of the chain ALTERs: tenants, users, orders,
-- order_items, invoices, menu, taxes, tables, and the other first-generation
-- entities.
--
-- They used to be created by \`restropro_saas.sql\`, which docker-compose
-- loaded as the database init script. The migrations therefore had two
-- sources of truth and a fresh compose database never ran a migration at all.
-- This file makes \`backend/migrations\` the only schema source.
--
-- Generated from the dump (table definitions only, no data) by
-- \`tools/extract-legacy-baseline.js\`. Do not hand-edit: change the generator.
-- ============================================================================

SET FOREIGN_KEY_CHECKS = 0;
`;

  const body = blocks.map((b) => `\n-- ${b.table}\n${b.sql}\n`).join("");
  const footer = "\nSET FOREIGN_KEY_CHECKS = 1;\n";

  fs.writeFileSync(OUT, header + body + footer, "utf8");

  console.log(`Wrote ${OUT}`);
  console.log(`Tables: ${blocks.length}`);
  console.log(blocks.map((b) => b.table).join(", "));
}

main();
