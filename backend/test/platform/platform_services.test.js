/**
 * Announcements, agency, storage quota, trial enforcement and the account
 * layer: the decision logic of each of them.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const announcement = require("../../src/services/announcement.service");
const agency = require("../../src/services/agency.service");
const trialEnforcement = require("../../src/services/trial_enforcement.service");
const accountIdentity = require("../../src/services/account_identity.service");

const NOW = Date.parse("2026-10-22T12:00:00Z");

/* -------------------------------------------------------------------------- */
/* Announcements                                                                 */
/* -------------------------------------------------------------------------- */

test("an announcement is live inside its publish window", () => {
  assert.equal(
    announcement.isAnnouncementLive(
      { is_published: 1, publish_at: "2026-10-20T00:00:00Z", expires_at: "2026-11-01T00:00:00Z" },
      NOW
    ),
    true
  );
  assert.equal(
    announcement.isAnnouncementLive(
      { is_published: 1, publish_at: "2026-11-01T00:00:00Z" },
      NOW
    ),
    false
  );
  assert.equal(
    announcement.isAnnouncementLive(
      { is_published: 1, expires_at: "2026-10-01T00:00:00Z" },
      NOW
    ),
    false
  );
  assert.equal(announcement.isAnnouncementLive({ is_published: 0 }, NOW), false);
  assert.equal(announcement.isAnnouncementLive(null, NOW), false);
});

test("the targeting of an announcement is respected", () => {
  const all = { target_type: "all" };
  assert.equal(announcement.targetsTenant(all, all, 7, null, new Set()), true);

  const plan = { target_type: "plan", target_plan_id: 3 };
  assert.equal(announcement.targetsTenant(plan, plan, 7, 3, new Set()), true);
  assert.equal(announcement.targetsTenant(plan, plan, 7, 4, new Set()), false);
  assert.equal(announcement.targetsTenant(plan, plan, 7, null, new Set()), false);

  const tenants = { target_type: "tenants" };
  assert.equal(announcement.targetsTenant(tenants, tenants, 7, null, new Set([7])), true);
  assert.equal(announcement.targetsTenant(tenants, tenants, 8, null, new Set([7])), false);
});

/* -------------------------------------------------------------------------- */
/* Agency                                                                        */
/* -------------------------------------------------------------------------- */

test("the agency MRR uses the monthly value of the price", () => {
  assert.equal(agency.toMonthlyAmount(12000, "yearly"), 1000);
  assert.equal(agency.toMonthlyAmount(999, "monthly"), 999);
  assert.equal(agency.toMonthlyAmount(999, "YEARLY"), 83);
});

test("the agent dashboard counts the tenants, the activation and the churn", async () => {
  const pool = require("../../src/db/pool");
  const original = pool.getPool();

  pool.setPool({
    // `pool.query` resolves with the ROWS only (the [rows, fields] tuple is
    // unwrapped by the real implementation).
    query: async (sql) => {
      if (sql.includes("FROM agents")) {
        return [
          {
            id: 1,
            name: "Aisha",
            email: "aisha@agency.io",
            status: "active",
            commission_percent: 10,
          },
        ];
      }
      if (sql.includes("FROM agent_tenants")) {
        return [
          {
            tenant_id: 1,
            assigned_at: new Date().toISOString(),
            unassigned_at: null,
            name: "Active Tenant",
            is_active: 1,
            subscription_end: null,
            created_at: new Date().toISOString(),
            payment_gateway_price_id: "price_1",
          },
          {
            tenant_id: 2,
            assigned_at: new Date().toISOString(),
            unassigned_at: null,
            name: "Churned Tenant",
            is_active: 0,
            subscription_end: null,
            created_at: new Date().toISOString(),
            payment_gateway_price_id: "price_1",
          },
        ];
      }
      if (sql.includes("FROM plan_prices")) {
        return [
          {
            id: 1,
            plan_id: 1,
            country: "IN",
            currency: "INR",
            frequency: "monthly",
            amount: 1000,
            is_active: 1,
            is_default: 1,
            payment_gateway_price_id: "price_1",
          },
        ];
      }
      return [];
    },
    withTransaction: async (fn) => fn({ query: async () => [{ affectedRows: 1 }, []] }),
  });

  try {
    const dashboard = await agency.getAgentDashboard(1, { now: NOW });

    assert.equal(dashboard.tenantCount, 2);
    assert.equal(dashboard.activeTenants, 1);
    assert.equal(dashboard.churnedTenants, 1);
    assert.equal(dashboard.activationRate, 50);
    assert.equal(dashboard.churnRate, 50);
    // Only the ACTIVE tenant generates revenue.
    assert.equal(dashboard.mrr, 1000);
    assert.equal(dashboard.arr, 12000);
    assert.equal(dashboard.mrrByCurrency.INR, 1000);
    assert.equal(dashboard.commissionEarned, 100);
  } finally {
    pool.setPool(original);
  }
});

/* -------------------------------------------------------------------------- */
/* Trial enforcement                                                             */
/* -------------------------------------------------------------------------- */

test("a trial that ran out is detected", () => {
  assert.equal(
    trialEnforcement.isTrialExpired(
      { isTrialPlan: 1, is_active: 1, trial_ends_at: "2026-10-21T00:00:00Z" },
      NOW
    ),
    true
  );
});

test("a running trial is not expired", () => {
  assert.equal(
    trialEnforcement.isTrialExpired(
      { isTrialPlan: 1, is_active: 1, trial_ends_at: "2026-11-21T00:00:00Z" },
      NOW
    ),
    false
  );
});

test("a tenant that is not on a trial is never expired by the trial job", () => {
  assert.equal(
    trialEnforcement.isTrialExpired(
      { isTrialPlan: 0, is_active: 1, subscription_end: "2026-10-01T00:00:00Z" },
      NOW
    ),
    false
  );
});

test("an already locked tenant is not expired twice", () => {
  assert.equal(
    trialEnforcement.isTrialExpired(
      { isTrialPlan: 1, is_active: 0, trial_ends_at: "2026-10-01T00:00:00Z" },
      NOW
    ),
    false
  );
});

test("the deletion of a locked tenant is scheduled after the grace period", () => {
  const deletion = trialEnforcement.getDeletionDate(NOW);
  assert.equal(deletion.getTime() - NOW, trialEnforcement.GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000);
});

test("scheduled deletion is bound to the cutoff, targets exact tenants and never hard-deletes", async () => {
  const pool = require("../../src/db/pool");
  const original = pool.getPool();
  const calls = [];

  pool.setPool({
    query: async (sql, params = []) => {
      calls.push({ sql, params });
      if (sql.includes("FROM tenant_locks")) {
        return [
          { id: 11, tenant_id: 7 },
          { id: 12, tenant_id: 9 },
        ];
      }
      return [];
    },
    withTransaction: async (fn) => fn({ query: async () => [[]] }),
  });

  try {
    const dry = await trialEnforcement.processScheduledDeletions({ now: NOW, dryRun: true });
    assert.deepEqual(dry.tenants, [
      { tenantId: 7, dryRun: true },
      { tenantId: 9, dryRun: true },
    ]);

    const select = calls.find((c) => c.sql.includes("FROM tenant_locks"));
    assert.equal(select.params.length, 1, "the cutoff must be a bound parameter");
    assert.equal(new Date(select.params[0]).getTime(), NOW);
    assert.match(select.sql, /t\.is_active\s*=\s*0/, "re-subscribed tenants must be excluded");

    const dryWrites = calls.filter((c) => /^\s*(DELETE|UPDATE|INSERT)\b/i.test(c.sql));
    assert.equal(dryWrites.length, 0, "dryRun must emit no writes");

    calls.length = 0;
    const result = await trialEnforcement.processScheduledDeletions({ now: NOW });
    assert.deepEqual(result.tenants, [{ tenantId: 7 }, { tenantId: 9 }]);

    assert.equal(
      calls.filter((c) => /^\s*DELETE\b/i.test(c.sql)).length,
      0,
      "scheduled deletion must never hard-delete rows"
    );

    const tombstoned = calls.filter((c) => c.sql.includes("UPDATE tenant_locks"));
    assert.deepEqual(tombstoned.map((c) => c.params[0]), [11, 12]);
    for (const call of tombstoned) {
      assert.match(call.sql, /status\s*=\s*'deleted'/);
      assert.match(call.sql, /deleted_at\s*=\s*NOW\(\)/);
    }

    const archived = calls.filter((c) => c.sql.includes("UPDATE tenants"));
    assert.deepEqual(archived.map((c) => c.params[0]), [7, 9]);
    for (const call of archived) {
      assert.match(call.sql, /is_archived\s*=\s*1/);
      assert.match(call.sql, /archived_at\s*=\s*NOW\(\)/);
    }
  } finally {
    pool.setPool(original);
  }
});

/* -------------------------------------------------------------------------- */
/* Account identity                                                              */
/* -------------------------------------------------------------------------- */

test("an account session is active until it is revoked or expired", () => {
  const session = { expiry: new Date(NOW + 1000).toISOString() };
  assert.equal(accountIdentity.isSessionActive(session, NOW), true);
  assert.equal(
    accountIdentity.isSessionActive({ ...session, revoked_at: new Date(NOW).toISOString() }, NOW),
    false
  );
  assert.equal(
    accountIdentity.isSessionActive({ expiry: new Date(NOW - 1000).toISOString() }, NOW),
    false
  );
  assert.equal(accountIdentity.isSessionActive(null, NOW), false);
  // No expiry at all: the session never dies on its own.
  assert.equal(accountIdentity.isSessionActive({}, NOW), true);
});

test("the one time tokens are hashed, never stored in clear", () => {
  const hash = accountIdentity.hashToken("a-random-token");
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.equal(accountIdentity.hashToken("a-random-token"), hash);
  assert.notEqual(accountIdentity.hashToken("another-token"), hash);
});

test("the account roles are the documented ones", () => {
  assert.deepEqual(accountIdentity.ACCOUNT_ROLES, ["owner", "admin", "member"]);
});

test("a password reset refuses an expired or unknown token", async () => {
  const pool = require("../../src/db/pool");
  const original = pool.getPool();

  pool.setPool({
    query: async () => [],
    withTransaction: async (fn) => fn({ query: async () => [{ affectedRows: 1 }, []] }),
  });

  try {
    await assert.rejects(
      () => accountIdentity.resetPassword({ token: "x", password: "a-long-password" }),
      (error) => {
        assert.equal(error.status, 400);
        assert.equal(error.code, "INVALID_TOKEN");
        return true;
      }
    );
  } finally {
    pool.setPool(original);
  }
});

test("a weak password is refused", async () => {
  await assert.rejects(
    () => accountIdentity.registerAccount({ name: "Owner", email: "owner@example.com", password: "123" }),
    (error) => {
      assert.equal(error.code, "WEAK_PASSWORD");
      return true;
    }
  );
});
