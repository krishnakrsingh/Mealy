/**
 * System audit runner across modules (16.20): the read side of the audit
 * trail (audit_query.service). The write side (audit.service.record) is
 * exercised implicitly by every service test; this file proves the runner
 * can query, filter, paginate and shape what was written.
 *
 * The DB pool is stubbed, so no MySQL is needed.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../../src/db/pool");
const auditQuery = require("../../src/services/audit_query.service");

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                               */
/* -------------------------------------------------------------------------- */

test("the pagination is clamped to sane bounds", () => {
  assert.deepEqual(auditQuery.normalizePagination({}), { page: 1, perPage: 25, offset: 0 });
  assert.deepEqual(auditQuery.normalizePagination({ page: 3, perPage: 10 }), {
    page: 3,
    perPage: 10,
    offset: 20,
  });
  assert.equal(auditQuery.normalizePagination({ page: -2 }).page, 1);
  assert.equal(auditQuery.normalizePagination({ perPage: 100000 }).perPage, auditQuery.MAX_PER_PAGE);
  assert.equal(auditQuery.normalizePagination({ perPage: 0 }).perPage, 25, "0 falls back to the default");
});

test("every filter is a bound parameter, never an interpolation", () => {
  const { sql, params } = auditQuery.buildAuditFilters(7, {
    action: "refund",
    entity: "payment_refund",
    entityId: 42,
    username: "owner",
    from: "2026-01-01",
    to: "2026-02-01",
    search: "refund #42",
  });

  assert.ok(sql.startsWith("tenant_id = ?"));
  assert.ok(!sql.includes("refund #42"), "the search text never appears in the SQL");
  assert.equal(sql.split("?").length - 1, params.length, "one placeholder per bound value");
  assert.equal(params[0], 7);
  assert.ok(params.includes("%refund #42%"), "the search text is bound as a LIKE parameter");
});

test("a filter-less audit query is still tenant scoped", () => {
  const { sql, params } = auditQuery.buildAuditFilters(9, {});
  assert.equal(sql, "tenant_id = ?");
  assert.deepEqual(params, [9]);
});

test("the sort column is whitelisted and the direction is binary", () => {
  assert.equal(auditQuery.buildAuditOrder("created_at", "asc"), "created_at ASC");
  assert.equal(auditQuery.buildAuditOrder("action"), "action DESC");
  assert.equal(auditQuery.buildAuditOrder("password; DROP TABLE audit_logs"), "id DESC");
  assert.equal(auditQuery.buildAuditOrder("username", "sideways"), "username DESC");
  assert.ok(auditQuery.SORTABLE_COLUMNS.includes("id"));
});

test("JSON columns parse whatever the driver hands over", () => {
  assert.deepEqual(auditQuery.parseJsonColumn('{"a":1}'), { a: 1 });
  assert.deepEqual(auditQuery.parseJsonColumn({ a: 1 }), { a: 1 });
  assert.equal(auditQuery.parseJsonColumn("not json"), null);
  assert.equal(auditQuery.parseJsonColumn(null), null);
});

test("an audit row is shaped for the API with before/after objects", () => {
  const shaped = auditQuery.shapeAuditRow({
    id: 5,
    username: "owner",
    role: "owner",
    action: "refund",
    entity: "payment_refund",
    entity_id: "42",
    summary: "Approved refund #42",
    before_data: '{"status":"requested"}',
    after_data: { status: "approved" },
    meta: null,
    ip_address: "10.0.0.1",
    user_agent: "jest",
    created_at: "2026-10-26 10:00:00",
  });

  assert.equal(shaped.before.status, "requested");
  assert.equal(shaped.after.status, "approved");
  assert.equal(shaped.meta, null);
  assert.equal(shaped.summary, "Approved refund #42");
});

/* -------------------------------------------------------------------------- */
/* Queries (stubbed pool)                                                     */
/* -------------------------------------------------------------------------- */

function installStub(rows) {
  const seen = { list: null, count: null };
  pool.setPool({
    query: async (sql, params) => {
      if (sql.includes("COUNT(*)")) {
        seen.count = { sql, params };
        return [{ total: rows.length }];
      }
      seen.list = { sql, params };
      return rows;
    },
    withTransaction: async (fn) => fn({ query: async () => [[]] }),
  });
  return seen;
}

test("the runner lists the audit trail with pagination metadata", async () => {
  const rows = [
    { id: 1, action: "create", entity: "table_group", summary: "created", username: "w", before_data: null, after_data: null, meta: null },
    { id: 2, action: "refund", entity: "payment_refund", summary: "refund", username: "m", before_data: null, after_data: null, meta: null },
  ];
  const seen = installStub(rows);

  try {
    const result = await auditQuery.queryAuditLogs(1, { page: 2, perPage: 50, action: "refund" });

    assert.equal(result.rows.length, 2);
    assert.equal(result.pagination.total, 2);
    assert.equal(result.pagination.page, 2);
    assert.equal(result.pagination.totalPages, 1);

    assert.equal(seen.list.params[0], 1, "the tenant id is always bound");
    assert.ok(seen.list.sql.includes("LIMIT 50 OFFSET 50"));
    assert.equal(seen.count.sql.includes("tenant_id = ?"), true, "the count is tenant scoped too");
  } finally {
    pool.setPool(null);
  }
});

test("the distinct facet lists feed the filter dropdowns", async () => {
  pool.setPool({
    query: async (sql, params) => {
      if (sql.includes("GROUP BY action")) {
        assert.equal(params[0], 3, "the facet lists are tenant scoped");
        return [
          { action: "create", total: 4 },
          { action: "refund", total: 2 },
        ];
      }
      if (sql.includes("GROUP BY entity")) {
        return [{ entity: "payment_refund", total: 6 }];
      }
      if (sql.includes("DISTINCT username")) return [{ username: "owner" }, { username: "waiter" }];
      return [];
    },
    withTransaction: async (fn) => fn({ query: async () => [[]] }),
  });

  try {
    const actions = await auditQuery.distinctAuditActions(3);
    assert.deepEqual(actions, [
      { action: "create", total: 4 },
      { action: "refund", total: 2 },
    ]);
    const entities = await auditQuery.distinctAuditEntities(3);
    assert.equal(entities[0].entity, "payment_refund");
    const usernames = await auditQuery.distinctAuditUsernames(3);
    assert.deepEqual(usernames, ["owner", "waiter"]);
  } finally {
    pool.setPool(null);
  }
});

test("a single audit log is fetched tenant scoped", async () => {
  pool.setPool({
    query: async (sql, params) => {
      if (sql.includes("WHERE tenant_id = ? AND id = ?")) {
        assert.deepEqual(params, [1, 5]);
        return [
          {
            id: 5,
            username: "owner",
            action: "security",
            entity: "store_table",
            summary: "Table PIN set",
            before_data: null,
            after_data: '{"has_pin":true}',
            meta: null,
          },
        ];
      }
      return [];
    },
    withTransaction: async (fn) => fn({ query: async () => [[]] }),
  });

  try {
    const row = await auditQuery.getAuditLog(1, 5);
    assert.equal(row.action, "security");
    assert.deepEqual(row.after, { has_pin: true });
  } finally {
    pool.setPool(null);
  }
});

test("a missing audit log resolves to null instead of throwing", async () => {
  pool.setPool({ query: async () => [] });
  try {
    assert.equal(await auditQuery.getAuditLog(1, 404), null);
  } finally {
    pool.setPool(null);
  }
});
