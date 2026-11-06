/**
 * SEC-08 — tenant-scoped identity.
 *
 * Usernames used to be the global primary key of `users`. They are now unique
 * only inside a tenant: `users.user_id` is the surrogate key, staff attribution
 * points at it, and login has to resolve the tenant before checking a password.
 *
 * These tests cover the two halves of that contract:
 *   1. the schema the migrations actually produce, and
 *   2. the login resolver, including the ambiguous-username case.
 */

"use strict";

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const bcrypt = require("bcryptjs");

const BACKEND_ROOT = path.resolve(__dirname, "..", "..");
const MIGRATIONS = path.join(BACKEND_ROOT, "migrations");

function readMigration(name) {
  return fs.readFileSync(path.join(MIGRATIONS, name), "utf8");
}

function allMigrations() {
  return fs
    .readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => ({ file: f, sql: readMigration(f) }));
}

/* -------------------------------------------------------------------------- */
/* Schema                                                                      */
/* -------------------------------------------------------------------------- */

test("users has a surrogate key and a per-tenant username key", () => {
  const sql = readMigration("2026_10_22_000_legacy_core.sql");
  const users = sql.slice(sql.indexOf("CREATE TABLE IF NOT EXISTS `users`"));

  assert.match(users, /`user_id` int NOT NULL AUTO_INCREMENT/);
  assert.match(users, /PRIMARY KEY \(`user_id`\)/);
  assert.match(users, /UNIQUE KEY `uq_username_tenant` \(`tenant_id`, `username`\)/);
  assert.doesNotMatch(
    users,
    /PRIMARY KEY \(`username`\)/,
    "username must no longer be the primary key"
  );
});

test("no migration creates a foreign key to users(username)", () => {
  const offenders = [];
  for (const { file, sql } of allMigrations()) {
    if (/REFERENCES\s+`?users`?\s*\(\s*`?username`?\s*\)/i.test(sql)) {
      offenders.push(file);
    }
  }
  assert.deepEqual(
    offenders,
    [],
    "users(username) is not unique on its own; reference users(user_id) or (tenant_id, username)"
  );
});

test("staff attribution is a tenant-scoped username, stored in a string column", () => {
  const sql = readMigration("2026_10_22_000_legacy_core.sql");

  for (const table of ["orders", "invoices", "inventory_logs"]) {
    const start = sql.indexOf(`CREATE TABLE IF NOT EXISTS \`${table}\``);
    assert.notEqual(start, -1, `${table} must exist`);
    const block = sql.slice(start, sql.indexOf(") ENGINE=InnoDB", start));

    /* Every reader in the application treats the value as a username:
       the waiter board compares it with `req.user.username`, the reports
       join `users u ON u.username = ...`, and the commission report groups
       by it as `username`. A user id would silently match nothing. */
    assert.match(
      block,
      /`created_by` varchar\(255\) DEFAULT NULL/,
      `${table}.created_by must be a username string`
    );
    assert.doesNotMatch(
      block,
      /FOREIGN KEY \(`created_by`\) REFERENCES `users` \(`user_id`\)/,
      `${table}.created_by holds a username, so it must not be a user_id foreign key`
    );
  }
});

test("the POS checkout attributes the sale to the signed-in username", () => {
  const controller = fs.readFileSync(
    path.join(BACKEND_ROOT, "src", "controllers", "pos.controller.js"),
    "utf8"
  );
  const checkout = controller.slice(controller.indexOf("exports.createCheckout"));

  assert.match(
    checkout,
    /const username = req\.user\.username/,
    "checkout must take the username from the token"
  );
  assert.match(
    checkout,
    /createPosCheckoutDB\([\s\S]{0,900}?\busername\b/,
    "checkout must pass the token's username to the service"
  );
  assert.doesNotMatch(
    checkout,
    /const username = req\.body/,
    "the attribution must never come from the request body"
  );
});

test("session and reset tables stay username-keyed", () => {
  const sql = readMigration("2026_10_22_000_legacy_core.sql");

  const refresh = sql.slice(sql.indexOf("CREATE TABLE IF NOT EXISTS `refresh_tokens`"));
  assert.match(refresh, /`username` varchar\(255\)/);
  assert.doesNotMatch(
    refresh.slice(0, refresh.indexOf(") ENGINE=InnoDB")),
    /FOREIGN KEY \(`user_id`\)/,
    "superadmins have no users row, so refresh_tokens must not require a user_id"
  );

  const reset = sql.slice(sql.indexOf("CREATE TABLE IF NOT EXISTS `reset_password_tokens`"));
  assert.match(reset.slice(0, reset.indexOf(") ENGINE=InnoDB")), /PRIMARY KEY \(`username`\)/);
});

/* -------------------------------------------------------------------------- */
/* Login tenant resolution                                                     */
/* -------------------------------------------------------------------------- */

const { setConnectionFactory } = require("../../src/config/mysql.db");
const { signInDB } = require("../../src/services/auth.service");

const PASSWORD = "correct horse battery staple";
const HASH = bcrypt.hashSync(PASSWORD, 4);

function userRow(overrides) {
  return {
    user_id: 1,
    username: "admin",
    password: HASH,
    name: "Admin",
    role: "admin",
    tenant_id: 1,
    tenant_name: "Alpha",
    is_active: 1,
    token_version: 1,
    ...overrides,
  };
}

/** Install a stub pool that answers the sign-in query with `rows`. */
function withUsers(rows) {
  setConnectionFactory(async () => ({
    async query() {
      return [rows, []];
    },
    release() {},
  }));
  return () => setConnectionFactory(null);
}

test("a unique username signs in without a tenant hint", async (t) => {
  const restore = withUsers([userRow()]);
  t.after(restore);

  const user = await signInDB("admin", PASSWORD);
  assert.equal(user.user_id, 1);
  assert.equal(user.tenant_id, 1);
});

test("the same username in two tenants is ambiguous without a hint", async (t) => {
  const restore = withUsers([
    userRow({ user_id: 1, tenant_id: 1, tenant_name: "Alpha" }),
    userRow({ user_id: 2, tenant_id: 2, tenant_name: "Beta" }),
  ]);
  t.after(restore);

  await assert.rejects(() => signInDB("admin", PASSWORD), (error) => {
    assert.equal(error.code, "TENANT_REQUIRED");
    return true;
  });
});

test("a tenant id resolves the ambiguous username", async (t) => {
  const restore = withUsers([
    userRow({ user_id: 1, tenant_id: 1, tenant_name: "Alpha" }),
    userRow({ user_id: 2, tenant_id: 2, tenant_name: "Beta" }),
  ]);
  t.after(restore);

  const user = await signInDB("admin", PASSWORD, 2);
  assert.equal(user.user_id, 2);
  assert.equal(user.tenant_id, 2);
});

test("a tenant name resolves the ambiguous username", async (t) => {
  const restore = withUsers([
    userRow({ user_id: 1, tenant_id: 1, tenant_name: "Alpha" }),
    userRow({ user_id: 2, tenant_id: 2, tenant_name: "Beta" }),
  ]);
  t.after(restore);

  const user = await signInDB("admin", PASSWORD, "alpha");
  assert.equal(user.tenant_id, 1);
});

test("a hint that matches no tenant is rejected", async (t) => {
  const restore = withUsers([userRow()]);
  t.after(restore);

  assert.equal(await signInDB("admin", PASSWORD, "Gamma"), null);
});

test("the wrong password is still rejected after tenant resolution", async (t) => {
  const restore = withUsers([userRow()]);
  t.after(restore);

  assert.equal(await signInDB("admin", "not-the-password"), null);
});
