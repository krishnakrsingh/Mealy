/**
 * Tenant isolation helpers.
 *
 * MySQL has no row-level security, and views cannot reference user variables
 * (ER_VIEW_SELECT_VARIABLE). Early code tried the "one filtered view per table"
 * pattern; it never applied and never ran. What remains (and is tested here) is
 * the async tenant context, plus a guard that no migration reintroduces the
 * impossible views.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const MIGRATIONS = path.join(__dirname, "..", "..", "migrations");

const mysqlDb = require("../../src/config/mysql.db");

test("the tenant context is bound to the asynchronous context", async () => {
  assert.equal(mysqlDb.getTenantContext(), null);

  let inner = null;
  await mysqlDb.runWithTenantContext(42, async () => {
    inner = mysqlDb.getTenantContext();
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
  assert.equal(inner, 42);
  assert.equal(mysqlDb.getTenantContext(), null);
});

test("no migration creates a view that reads a session variable", () => {
  for (const file of fs.readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql"))) {
    const sql = fs.readFileSync(path.join(MIGRATIONS, file), "utf8");
    // Comments are allowed to name the pattern they explain.
    const executable = sql.replace(/^\s*--.*$/gm, "");
    assert.equal(
      /CREATE\s+(?:OR\s+REPLACE\s+)?VIEW/i.test(executable),
      false,
      `${file} creates a view; MySQL views cannot filter by a session variable`
    );
  }
});
