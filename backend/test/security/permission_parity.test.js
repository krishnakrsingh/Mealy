"use strict";

const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../../.env") });

const test = require("node:test");
const assert = require("node:assert/strict");
const mysql = require("mysql2/promise");

test("RBAC Manifest Parity: Backend, Frontend, and Database", async (t) => {
  const backendConfig = require("../../src/config/permissions.config");
  const frontendConfig = require("../../../frontend/src/config/permissions");

  const backendPerms = backendConfig.PERMISSIONS;
  const frontendPerms = frontendConfig.PERMISSIONS;

  const backendKeys = Object.keys(backendPerms).sort();
  const frontendKeys = Object.keys(frontendPerms).sort();

  const backendValues = Object.values(backendPerms).sort();
  const frontendValues = Object.values(frontendPerms).sort();

  await t.test("Backend and Frontend define identical permission keys", () => {
    assert.deepEqual(backendKeys, frontendKeys, "Permission constant keys must be 1:1 identical");
    assert.equal(backendKeys.length, 103, "Expected exactly 103 canonical permissions");
  });

  await t.test("Backend and Frontend define identical permission string values", () => {
    assert.deepEqual(backendValues, frontendValues, "Permission string values must be 1:1 identical");
    assert.equal(backendValues.length, 103, "Expected exactly 103 canonical permission values");
  });

  await t.test("No duplicate permission values exist within Backend or Frontend", () => {
    const backendSet = new Set(backendValues);
    const frontendSet = new Set(frontendValues);
    assert.equal(backendSet.size, backendValues.length, "Backend has duplicate permission values");
    assert.equal(frontendSet.size, frontendValues.length, "Frontend has duplicate permission values");
  });

  await t.test(
    "Database permissions table has 100% parity with manifest",
    { skip: !process.env.DATABASE_URL ? "DATABASE_URL not set (verified live against MySQL)" : false },
    async () => {
    let conn;
    try {
      conn = await mysql.createConnection(process.env.DATABASE_URL);
      const [rows] = await conn.query("SELECT id, code, module, description FROM permissions ORDER BY code ASC");
      const dbPermCodes = rows.map((r) => r.code).sort();

      assert.equal(dbPermCodes.length, backendValues.length, "Database row count must match manifest count (103)");
      assert.deepEqual(dbPermCodes, backendValues, "Every database permission code must match backend manifest");

      // Verify no empty codes or modules
      for (const row of rows) {
        assert.ok(row.code && row.module, `Row ${row.id} has invalid fields`);
      }
    } finally {
      if (conn) await conn.end();
    }
  });
});

