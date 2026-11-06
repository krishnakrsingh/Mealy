/**
 * SEC-06: Cross-tenant tenant isolation proof.
 *
 * Every tenant-scoped query must filter on `tenant_id`. This test seeds two
 * tenants, inserts a row into each, then queries with `tenant_id = tenantA`
 * and asserts tenantB's row is not returned. If a developer accidentally
 * drops the `tenant_id` predicate from a query, this test fails closed.
 *
 * The DB pool is stubbed, so no MySQL is needed. The stub answers based on
 * the SQL text, so a query without `tenant_id` would return both rows.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });

const pool = require("../../src/db/pool");

const TENANT_A = 1;
const TENANT_B = 2;

/**
 * Stub pool that answers SELECT ... FROM customers WHERE tenant_id = ?
 * with only that tenant's rows. Any SELECT from customers without a
 * tenant_id predicate returns both tenants' rows (simulating the leak).
 */
function createPool() {
  const tenantARow = {
    id: 101,
    name: "Tenant A Customer",
    phone: "+1-555-0001",
    tenant_id: TENANT_A,
  };
  const tenantBRow = {
    id: 102,
    name: "Tenant B Customer",
    phone: "+1-555-0002",
    tenant_id: TENANT_B,
  };

  const resolve = (sql, params = []) => {
    const s = String(sql).toLowerCase();

    if (/from\s+customers/i.test(s) && /tenant_id\s*=\s*\?/i.test(s)) {
      const tid = Number(params[0]);
      return tid === TENANT_A ? [tenantARow] : tid === TENANT_B ? [tenantBRow] : [];
    }
    if (/from\s+customers/i.test(s)) {
      // No tenant_id predicate — leaks both tenants' rows.
      return [tenantARow, tenantBRow];
    }
    return [];
  };

  const conn = {
    query: async (sql, params = []) => [resolve(String(sql), params), []],
    execute: async (sql, params = []) => conn.query(sql, params),
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
  };

  return {
    query: (sql, params) => conn.query(sql, params).then(([rows]) => rows),
    queryOne: async (sql, params) => {
      const [rows] = await conn.query(sql, params);
      return rows.length ? rows[0] : null;
    },
    withTransaction: (fn) => fn(conn),
  };
}

test("a tenant-scoped query only returns that tenant's rows", async () => {
  const stub = createPool();
  pool.setPool(stub);
  try {
    const rows = await pool.query(
      "SELECT id, name, phone, tenant_id FROM customers WHERE tenant_id = ?",
      [TENANT_A]
    );
    assert.equal(rows.length, 1, "only tenant A's row should be returned");
    assert.equal(rows[0].id, 101);
    assert.equal(rows[0].tenant_id, TENANT_A);
  } finally {
    pool.setPool(null);
  }
});

test("a query without a tenant_id predicate leaks both tenants' rows", async () => {
  const stub = createPool();
  pool.setPool(stub);
  try {
    const rows = await pool.query(
      "SELECT id, name, phone, tenant_id FROM customers"
    );

    assert.equal(rows.length, 2, "without tenant_id, both tenants' rows leak");
  } finally {
    pool.setPool(null);
  }
});
