/**
 * Tenant-isolation regression test.
 *
 * The application layer is the only isolation boundary — there is no
 * database-level row-level security. Every statement that touches a
 * tenant-owned table must therefore be provably scoped to one tenant.
 *
 * The analysis lives in `./_tenant_scan.js` so that
 * `scripts/scan-tenant-scoping.js` enforces exactly the same rule set. The set
 * of tenant-owned tables is derived from `migrations/*.sql` (any table with a
 * `tenant_id` column), so a new tenant table is covered the moment its
 * migration lands.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { SRC_DIR, walkFiles, rel, findSqlStatements } = require("./_scanner");
const { loadTenantTables } = require("./_schema");
const {
  TENANT_TABLES,
  ALLOWED_GLOBAL_STATEMENTS,
  scanTenantScoping,
  knownStatementKeys,
} = require("./_tenant_scan");

test("every tenant-owned query is scoped to a tenant", () => {
  const violations = scanTenantScoping().map((v) => `${v.key} — ${v.sql.slice(0, 160)}`);

  assert.deepEqual(
    violations,
    [],
    `Tenant-owned query without a provable tenant_id filter:\n${violations.join("\n")}\n\n` +
      "Add `tenant_id = ?` to the statement (and bind it), or record the statement " +
      "in ALLOWED_GLOBAL_STATEMENTS (test/security/_tenant_scan.js) with a justification."
  );
});

test("no UPDATE or DELETE on a tenant table is missing the tenant filter", () => {
  const violations = scanTenantScoping()
    .filter((v) => /\b(UPDATE|DELETE\s+FROM)\b/i.test(v.sql))
    .map((v) => `${v.key} — ${v.sql.slice(0, 160)}`);

  assert.deepEqual(
    violations,
    [],
    `Tenant-owned write without a provable tenant_id filter:\n${violations.join("\n")}`
  );
});

test("the allow-list has no stale entries", () => {
  const known = knownStatementKeys();
  const stale = Object.keys(ALLOWED_GLOBAL_STATEMENTS).filter((key) => !known.has(key));

  assert.deepEqual(
    stale,
    [],
    `Stale entries in ALLOWED_GLOBAL_STATEMENTS (the statement moved or was removed):\n${stale.join("\n")}`
  );
});

test("every allow-listed statement has a written justification", () => {
  const missing = Object.entries(ALLOWED_GLOBAL_STATEMENTS)
    .filter(([, reason]) => typeof reason !== "string" || reason.trim().length < 20)
    .map(([key]) => key);

  assert.deepEqual(missing, [], `Allow-listed statements without a justification:\n${missing.join("\n")}`);
});

test("the tenant table list is derived from the migrations", () => {
  const derived = loadTenantTables();

  assert.ok(derived.length > 250, `expected the migrations to define many tenant tables, saw ${derived.length}`);
  assert.deepEqual(
    TENANT_TABLES,
    derived,
    "TENANT_TABLES must come from migrations, not a hardcoded list"
  );

  /* The tables a cross-tenant read would leak are the ones that matter most. */
  for (const table of ["orders", "invoices", "payments", "users", "customers"]) {
    assert.ok(TENANT_TABLES.includes(table), `expected ${table} to be tenant owned`);
  }
});

test("the tenant scan actually inspects the source tree", () => {
  const files = walkFiles(SRC_DIR);
  assert.ok(files.length > 50, `expected the scanner to walk src/, saw ${files.length} files`);

  let statements = 0;
  for (const file of files) statements += findSqlStatements(file).length;
  assert.ok(statements > 500, `expected many SQL statements, saw ${statements}`);

  /* And it must actually exercise the tenant path, not just return []. */
  const withTenantTables = [];
  for (const file of files) {
    for (const stmt of findSqlStatements(file)) {
      if (TENANT_TABLES.some((t) => new RegExp(`\\b${t}\\b`, "i").test(stmt.sql))) {
        withTenantTables.push(`${rel(file)}:${stmt.line}`);
      }
    }
  }
  assert.ok(
    withTenantTables.length > 300,
    `expected the scan to see many tenant-table statements, saw ${withTenantTables.length}`
  );
});
