/**
 * Announcements, agency, storage quota, trial enforcement and the account
 * layer: the decision logic of each of them.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/mealy_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const trialEnforcement = require("../../src/services/trial_enforcement.service");
const accountIdentity = require("../../src/services/account_identity.service");

const NOW = Date.parse("2026-10-22T12:00:00Z");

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
