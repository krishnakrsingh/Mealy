/**
 * The tenant data lifecycle: the purge guard and the completeness of the
 * table list.
 */

"use strict";

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const tenantData = require("../../src/services/tenant_data.service");

const BACKEND_ROOT = path.resolve(__dirname, "..", "..");
const MIGRATIONS_DIR = path.join(BACKEND_ROOT, "migrations");
const BASE_SCHEMA = path.join(BACKEND_ROOT, "restropro_saas.sql");

/* -------------------------------------------------------------------------- */
/* The purge guard                                                              */
/* -------------------------------------------------------------------------- */

test("the purge needs the exact name of the tenant", () => {
  assert.equal(tenantData.matchesPurgeConfirmation("Spice Route", "Spice Route"), true);
  assert.equal(tenantData.matchesPurgeConfirmation("Spice Route", "spice route"), false);
  assert.equal(tenantData.matchesPurgeConfirmation("Spice Route", "Spice Route "), true);
  assert.equal(tenantData.matchesPurgeConfirmation("Spice Route", "Spice"), false);
  assert.equal(tenantData.matchesPurgeConfirmation("Spice Route", ""), false);
  assert.equal(tenantData.matchesPurgeConfirmation("Spice Route", undefined), false);
});

test("the purge refuses an empty name", () => {
  assert.equal(tenantData.matchesPurgeConfirmation("", "anything"), false);
  assert.equal(tenantData.matchesPurgeConfirmation(null, null), false);
});

test("the purge guard throws when the confirmation does not match", () => {
  assert.throws(
    () => tenantData.assertPurgeConfirmation("Spice Route", "wrong"),
    (error) => {
      assert.equal(error.name, "AppError");
      assert.equal(error.code, "PURGE_CONFIRMATION_MISMATCH");
      assert.equal(error.status, 400);
      return true;
    }
  );
});

test("the purge guard passes when the confirmation matches", () => {
  assert.doesNotThrow(() => tenantData.assertPurgeConfirmation("Spice Route", "Spice Route"));
});

/* -------------------------------------------------------------------------- */
/* The completeness of the table list                                           */
/* -------------------------------------------------------------------------- */

/**
 * Every table of the schema, with the information whether it is tenant scoped.
 * @returns {Map<string, {name: string, tenantScoped: boolean}>}
 */
function readSchemaTables() {
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith(".sql"))
    .map((name) => path.join(MIGRATIONS_DIR, name));

  files.push(BASE_SCHEMA);

  const tables = new Map();
  const pattern = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?(\w+)`?\s*\(([\s\S]*?)\n\)\s*ENGINE/gi;

  for (const file of files) {
    const sql = fs.readFileSync(file, "utf8");
    let match;
    while ((match = pattern.exec(sql)) !== null) {
      const name = match[1];
      const body = match[2];
      tables.set(name, { name, tenantScoped: /`?tenant_id`?\s+(INT|BIGINT)/i.test(body) });
    }
  }

  return tables;
}

test("the schema of the platform can be read", () => {
  const tables = readSchemaTables();
  assert.ok(tables.size > 50, `expected many tables, saw ${tables.size}`);
  assert.ok(tables.has("menu_items"));
  assert.ok(tables.has("orders"));
});

test("every tenant scoped table of the schema is in the lifecycle list", () => {
  const tables = readSchemaTables();
  const listed = new Set(tenantData.TENANT_TABLES.map((entry) => entry.table));

  const missing = [];
  for (const table of tables.values()) {
    if (!table.tenantScoped) continue;
    if (listed.has(table.name)) continue;
    missing.push(table.name);
  }

  assert.deepEqual(
    missing,
    [],
    `These tenant scoped tables are not exported or purged:\n${missing.join("\n")}`
  );
});

test("every table of the lifecycle list exists in the schema", () => {
  const tables = readSchemaTables();
  const unknown = tenantData.TENANT_TABLES
    .map((entry) => entry.table)
    .filter((table) => !tables.has(table));

  assert.deepEqual(unknown, [], `These tables do not exist:\n${unknown.join("\n")}`);
});

test("the lifecycle list has no duplicate table", () => {
  const seen = new Set();
  const duplicates = [];
  for (const entry of tenantData.TENANT_TABLES) {
    if (seen.has(entry.table)) duplicates.push(entry.table);
    seen.add(entry.table);
  }
  assert.deepEqual(duplicates, []);
});

test("the lifecycle list keeps the parents before the children", () => {
  const order = tenantData.TENANT_TABLES.map((entry) => entry.table);
  const index = (table) => order.indexOf(table);

  // A menu item is referenced by a recipe, so it has to come first.
  assert.ok(index("menu_items") < index("menu_item_recipes"));
  // An order carries its items.
  assert.ok(index("orders") < index("order_items"));
  // A payment belongs to an invoice.
  assert.ok(index("invoices") < index("payments"));
  // A user is referenced by the roles of the user.
  assert.ok(index("users") < index("user_roles"));
  // A file is referenced by nothing, but the audit log is written last.
  assert.ok(index("files") < index("audit_logs"));
});

test("every foreign key of a table points at an earlier table", () => {
  const order = tenantData.TENANT_TABLES.map((entry) => entry.table);
  const position = new Map(order.map((table, index) => [table, index]));
  const discovered = tenantData.discoverSchemaTables();

  const violations = [];
  for (const [name, entry] of discovered) {
    if (!position.has(name)) continue;
    for (const parent of entry.parents) {
      if (!position.has(parent)) continue; // a parent that is not tenant scoped
      if (position.get(parent) >= position.get(name)) {
        violations.push(`${parent} (${position.get(parent)}) -> ${name} (${position.get(name)})`);
      }
    }
  }

  assert.deepEqual(violations, [], `A parent table comes after its child:\n${violations.join("\n")}`);
});

test("the list covers every tenant scoped table of the schema", () => {
  const discovered = tenantData.discoverSchemaTables();
  const listed = new Set(tenantData.TENANT_TABLES.map((entry) => entry.table));

  const missing = [...discovered.keys()].filter((name) => !listed.has(name));
  assert.deepEqual(missing, []);
  assert.ok(discovered.size > 50, `expected many tenant tables, saw ${discovered.size}`);
});
