/**
 * Support access grants: temporary, auditable administrator access.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const supportAccess = require("../../src/services/support_access.service");

const NOW = Date.parse("2026-10-22T12:00:00Z");

test("a grant is active until its expiry", () => {
  const grant = {
    status: "active",
    expires_at: new Date(NOW + 60 * 60 * 1000).toISOString(),
  };
  assert.equal(supportAccess.isGrantActive(grant, NOW), true);
});

test("an expired grant is not active", () => {
  const grant = {
    status: "active",
    expires_at: new Date(NOW - 1000).toISOString(),
  };
  assert.equal(supportAccess.isGrantActive(grant, NOW), false);
});

test("a revoked grant is not active", () => {
  const grant = {
    status: "revoked",
    expires_at: new Date(NOW + 60 * 60 * 1000).toISOString(),
  };
  assert.equal(supportAccess.isGrantActive(grant, NOW), false);

  assert.equal(
    supportAccess.isGrantActive(
      { status: "active", revoked_at: new Date(NOW).toISOString(), expires_at: new Date(NOW + 1000).toISOString() },
      NOW
    ),
    false
  );
});

test("a grant without an expiry is never active", () => {
  assert.equal(supportAccess.isGrantActive({ status: "active" }, NOW), false);
  assert.equal(supportAccess.isGrantActive(null, NOW), false);
});

test("the default expiry is clamped between one hour and thirty days", () => {
  // defaultExpiry computes against its own Date.now(), so bracket the call
  // rather than subtracting a later Date.now() (which loses the elapsed ms).
  const before = Date.now();
  const oneHour = supportAccess.defaultExpiry(1);
  const thirtyDays = supportAccess.defaultExpiry(9999);
  const tooSmall = supportAccess.defaultExpiry(0);
  const after = Date.now();

  const clamped = (expiry, expectedMs) => {
    assert.ok(
      expiry.getTime() >= before + expectedMs && expiry.getTime() <= after + expectedMs,
      `expected expiry ${expiry.toISOString()} to be ${expectedMs}ms after a clock reading between ${before} and ${after}`
    );
  };

  clamped(oneHour, 60 * 60 * 1000);
  clamped(thirtyDays, 30 * 24 * 60 * 60 * 1000);
  // Zero is replaced by the 24 hour default.
  clamped(tooSmall, 24 * 60 * 60 * 1000);
});

test("the grant is written and audited", async () => {
  const pool = require("../../src/db/pool");
  const original = pool.getPool();

  const statements = [];
  let nextId = 100;

  pool.setPool({
    query: async (sql, params) => {
      statements.push({ sql, params });
      if (sql.includes("INSERT INTO support_access_grants")) {
        nextId += 1;
        return [{ insertId: nextId }, []];
      }
      return [{ affectedRows: 1 }, []];
    },
    queryOne: async (sql, params) => {
      statements.push({ sql, params });
      return null;
    },
    withTransaction: async (fn) => {
      const conn = {
        query: async (sql, params) => {
          statements.push({ sql, params });
          if (sql.includes("INSERT INTO support_access_grants")) {
            nextId += 1;
            return [{ insertId: nextId }, []];
          }
          if (sql.includes("SELECT id, tenant_id, support_username")) {
            return [
              [
                {
                  id: nextId,
                  tenant_id: 7,
                  support_username: "support@restropro.io",
                  status: "active",
                  expires_at: new Date(Date.now() + 3600_000).toISOString(),
                  created_at: new Date().toISOString(),
                },
              ],
              [],
            ];
          }
          return [{ affectedRows: 1 }, []];
        },
      };
      return fn(conn);
    },
  });

  try {
    const grant = await supportAccess.grantAccess({
      tenantId: 7,
      supportUsername: "support@restropro.io",
      grantedBy: "owner@example.com",
      hours: 2,
      reason: "Investigating a payment issue",
      scope: "admin",
    });

    assert.ok(grant.id);
    assert.equal(grant.support_username, "support@restropro.io");

    // The grant is stored...
    assert.ok(statements.some((call) => call.sql.includes("INSERT INTO support_access_grants")));

    // ...and the previous grant of that user is closed.
    assert.ok(
      statements.some(
        (call) => call.sql.includes("UPDATE support_access_grants") && call.sql.includes("revoked_at = NOW()")
      )
    );

    // ...and the audit trail records it.
    const auditRow = statements.find((call) => call.sql.includes("INSERT INTO audit_logs"));
    assert.ok(auditRow, "the grant must be written to the audit trail");
    assert.ok(
      auditRow.params.includes("support_access_grant"),
      "the audit row must name the support access grant"
    );
  } finally {
    pool.setPool(original);
  }
});

test("every action taken under a grant is stamped with the grant id", async () => {
  const pool = require("../../src/db/pool");
  const original = pool.getPool();

  const statements = [];
  pool.setPool({
    query: async (sql, params) => {
      statements.push({ sql, params });
      return [{ affectedRows: 1 }, []];
    },
    queryOne: async () => null,
    withTransaction: async (fn) => fn({ query: async (sql, params) => {
      statements.push({ sql, params });
      return [{ affectedRows: 1 }, []];
    } }),
  });

  try {
    await supportAccess.recordAction({
      grant: { id: 55, tenant_id: 7 },
      username: "support@restropro.io",
      action: "order.void",
      entity: "order",
      entityId: 123,
      summary: "Voided order 123 for the customer",
      tenantId: 7,
    });

    const accessLog = statements.find((call) => call.sql.includes("INSERT INTO support_access_log"));
    assert.ok(accessLog, "the action must be written to the support access log");
    assert.deepEqual(accessLog.params.slice(0, 2), [55, 7]);

    const auditRow = statements.find((call) => call.sql.includes("INSERT INTO audit_logs"));
    assert.ok(auditRow, "the action must be written to the audit trail");
    const meta = auditRow.params.find((value) => typeof value === "string" && value.includes("grant_id"));
    assert.ok(meta, "the audit row must carry the grant id");
    assert.match(meta, /"grant_id":55/);
  } finally {
    pool.setPool(original);
  }
});

test("a grant refuses an expiry in the past", async () => {
  await assert.rejects(
    () =>
      supportAccess.grantAccess({
        tenantId: 7,
        supportUsername: "support@restropro.io",
        expiresAt: new Date(Date.now() - 60_000),
      }),
    (error) => {
      assert.equal(error.status, 400);
      assert.equal(error.code, "INVALID_EXPIRY");
      return true;
    }
  );
});

test("a grant refuses an unknown scope", async () => {
  await assert.rejects(
    () =>
      supportAccess.grantAccess({
        tenantId: 7,
        supportUsername: "support@restropro.io",
        scope: "superuser",
      }),
    (error) => {
      assert.equal(error.code, "INVALID_SCOPE");
      return true;
    }
  );
});
