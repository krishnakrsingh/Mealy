/**
 * Trial enforcement + tenant lock.
 *
 * The Stripe / Paystack webhooks handle the HAPPY path (a subscription that is
 * created, renewed or cancelled). This service handles the ABANDONED case:
 * a tenant that started a trial and never converted.
 *
 * The job:
 *   1. finds the trials that ran out,
 *   2. locks the tenant (the API answers 402 with the reason),
 *   3. schedules the deletion of the tenant data after the grace period,
 *   4. notifies the owner.
 */

const { query, queryOne, withTransaction } = require("../db/pool");
const { AppError } = require("../utils/errors");
const audit = require("./audit.service");
const events = require("./events.service");
const scheduler = require("../jobs/scheduler");

/** How many days a locked tenant is kept before its data is deleted. */
const GRACE_PERIOD_DAYS = 30;

/** How often the job runs (every 6 hours). */
const JOB_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** The name of the scheduler job. */
const JOB_NAME = "platform.trial_enforcement";

/** The reasons a tenant can be locked for. */
const LOCK_REASONS = {
  TRIAL_EXPIRED: "TRIAL_EXPIRED",
  SUBSCRIPTION_EXPIRED: "SUBSCRIPTION_EXPIRED",
  PAYMENT_FAILED: "PAYMENT_FAILED",
  ADMIN_LOCKED: "ADMIN_LOCKED",
};

/**
 * Whether a trial has run out.
 *
 * @param {object} tenant { isTrialPlan, trial_ends_at, subscription_end, is_active }
 * @param {number} [now] epoch ms
 * @returns {boolean}
 */
function isTrialExpired(tenant, now = Date.now()) {
  if (!tenant) return false;
  if (Number(tenant.isTrialPlan || 0) !== 1) return false;
  if (Number(tenant.is_active || 0) !== 1) return false;
  const raw = tenant.trial_ends_at || tenant.subscription_end || null;
  if (!raw) return false;
  const end = new Date(raw).getTime();
  if (!Number.isFinite(end)) return false;
  return end <= Number(now);
}

/**
 * The moment the data of a locked tenant is deleted.
 * @param {number} [from] epoch ms
 */
function getDeletionDate(from = Date.now()) {
  return new Date(Number(from) + GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000);
}

/**
 * The lock state of a tenant.
 * @param {number} tenantId
 */
async function getTenantLock(tenantId) {
  const tenant = await queryOne(
    `SELECT id, name, is_active, isTrialPlan, subscription_end, trial_ends_at, lock_reason, locked_at
       FROM tenants WHERE id = ? LIMIT 1`,
    [tenantId]
  );
  if (!tenant) return null;

  const lock = await queryOne(
    `SELECT id, status, reason, locked_at, unlock_at, delete_scheduled_at, deleted_at, notified_at
       FROM tenant_locks WHERE tenant_id = ? ORDER BY id DESC LIMIT 1`,
    [tenantId]
  );

  return {
    tenantId: Number(tenantId),
    name: tenant.name,
    isActive: Boolean(tenant.is_active),
    isLocked: !tenant.is_active,
    reason: tenant.lock_reason || (lock ? lock.reason : null),
    lockedAt: tenant.locked_at || (lock ? lock.locked_at : null),
    deleteScheduledAt: lock ? lock.delete_scheduled_at : null,
    lock,
  };
}

/**
 * Lock a tenant: it can no longer use the API (402) and every session is
 * revoked.
 *
 * @param {object} params { tenantId, reason, notify, actor }
 * @returns {Promise<object>} the lock state
 */
async function lockTenant(params = {}) {
  const { tenantId, reason = LOCK_REASONS.ADMIN_LOCKED, notify = false, actor = null } = params;
  if (!tenantId) throw AppError.badRequest("MISSING_TENANT", "A tenant is required");

  const tenant = await queryOne("SELECT id, name FROM tenants WHERE id = ? LIMIT 1", [tenantId]);
  if (!tenant) throw AppError.notFound("TENANT_NOT_FOUND", "The tenant was not found");

  const lockedAt = new Date();
  const deleteScheduledAt = getDeletionDate(lockedAt.getTime());

  await withTransaction(async (conn) => {
    await conn.query(
      `UPDATE tenants SET is_active = 0, locked_at = ?, lock_reason = ? WHERE id = ?`,
      [lockedAt, reason, tenantId]
    );
    await conn.query(
      `INSERT INTO tenant_locks (tenant_id, status, reason, locked_at, delete_scheduled_at)
       VALUES (?, 'locked', ?, ?, ?)`,
      [tenantId, reason, lockedAt, deleteScheduledAt]
    );
    // Every session of the tenant dies with the lock.
    await conn.query("DELETE FROM refresh_tokens WHERE tenant_id = ?", [tenantId]);
    await conn.query("UPDATE account_sessions SET revoked_at = NOW() WHERE active_tenant_id = ? AND revoked_at IS NULL", [
      tenantId,
    ]);
  });

  await audit.record(
    {
      action: audit.ACTIONS.SECURITY,
      entity: "tenant",
      entity_id: tenantId,
      summary: `Tenant locked (${reason})`,
      meta: { reason, delete_scheduled_at: deleteScheduledAt },
    },
    { tenant_id: tenantId, username: actor }
  );

  events.emit("tenant.locked", { tenantId, reason, deleteScheduledAt });

  if (notify) {
    await notifyOwner(tenantId, reason).catch((error) =>
      console.error("[trial-enforcement] could not notify the owner:", error.message)
    );
  }

  return getTenantLock(tenantId);
}

/**
 * Unlock a tenant.
 * @param {object} params { tenantId, actor }
 */
async function unlockTenant(params = {}) {
  const { tenantId, actor = null } = params;
  if (!tenantId) throw AppError.badRequest("MISSING_TENANT", "A tenant is required");

  await withTransaction(async (conn) => {
    await conn.query(
      `UPDATE tenants SET is_active = 1, locked_at = NULL, lock_reason = NULL WHERE id = ?`,
      [tenantId]
    );
    await conn.query(
      `UPDATE tenant_locks SET status = 'released' WHERE tenant_id = ? AND status IN ('locked','scheduled_for_deletion')`,
      [tenantId]
    );
  });

  await audit.record(
    {
      action: audit.ACTIONS.SECURITY,
      entity: "tenant",
      entity_id: tenantId,
      summary: "Tenant unlocked",
    },
    { tenant_id: tenantId, username: actor }
  );

  events.emit("tenant.unlocked", { tenantId });
  return getTenantLock(tenantId);
}

/**
 * Notify the owner of a tenant (through the notification service when it is
 * available, and through the audit trail always).
 *
 * @param {number} tenantId
 * @param {string} reason
 */
async function notifyOwner(tenantId, reason) {
  const owner = await queryOne(
    `SELECT username, email FROM users WHERE tenant_id = ? AND role = 'admin' ORDER BY username LIMIT 1`,
    [tenantId]
  ).catch(() => null);

  await audit.record(
    {
      action: audit.ACTIONS.SECURITY,
      entity: "tenant",
      entity_id: tenantId,
      summary: `Owner notified about the lock (${reason})`,
    },
    { tenant_id: tenantId, username: owner ? owner.username : null }
  );

  try {
    // eslint-disable-next-line global-require, import/no-dynamic-require
    const notifications = require("./notification.service");
    if (notifications && typeof notifications.sendToUser === "function") {
      await notifications.sendToUser({
        tenantId,
        username: owner ? owner.username : null,
        title: "Your RestroPro trial has ended",
        body: `Your trial expired (${reason}). Subscribe to reactivate your account.`,
      });
    }
  } catch (error) {
    // The notification service is optional.
  }

  return owner;
}

/**
 * The trials that ran out and are not locked yet.
 * @param {number} [now]
 */
async function findExpiredTrials(now = Date.now()) {
  const rows = await query(
    `SELECT id, name, is_active, isTrialPlan, subscription_end, trial_ends_at, lock_reason
       FROM tenants
      WHERE isTrialPlan = 1
        AND is_active = 1
        AND COALESCE(trial_ends_at, subscription_end) IS NOT NULL
        AND COALESCE(trial_ends_at, subscription_end) <= ?`,
    [new Date(now)]
  );
  return rows;
}

/**
 * Run the enforcement: expire the trials, lock the tenants, schedule the
 * deletion and notify the owners.
 *
 * @param {object} [options] { now, dryRun }
 * @returns {Promise<{expired:number, locked:Array<object>}>}
 */
async function enforceTrials(options = {}) {
  const now = options.now === undefined ? Date.now() : Number(options.now);
  const expired = await findExpiredTrials(now);

  const locked = [];
  for (const tenant of expired) {
    if (options.dryRun) {
      locked.push({ tenantId: tenant.id, name: tenant.name, dryRun: true });
      continue;
    }
    const state = await lockTenant({
      tenantId: tenant.id,
      reason: LOCK_REASONS.TRIAL_EXPIRED,
      notify: true,
    });
    locked.push({ tenantId: tenant.id, name: tenant.name, lock: state });
  }

  return { expired: expired.length, locked };
}

/**
 * Delete the tenants whose deletion was scheduled and whose grace period has
 * passed.
 * @param {object} [options]
 */
async function processScheduledDeletions(options = {}) {
  const now = options.now === undefined ? new Date() : new Date(options.now);
  // P066-01: a tenant that re-subscribed (is_active = 1) must never be
  // archived/cleaned up, even if a stale lock row is still due.
  const due = await query(
    `SELECT l.id, l.tenant_id FROM tenant_locks l
       JOIN tenants t ON t.id = l.tenant_id
      WHERE l.status IN ('locked','scheduled_for_deletion')
        AND l.delete_scheduled_at IS NOT NULL
        AND l.delete_scheduled_at <= ?
        AND t.is_active = 0`,
    [now]
  );

  const deleted = [];
  for (const lock of due) {
    if (options.dryRun) {
      deleted.push({ tenantId: lock.tenant_id, dryRun: true });
      continue;
    }
    // P053-04: keep the lifecycle tombstone and archive the tenant instead of
    // hard-deleting it. A hard delete cascades away the tenant_locks row and
    // orphans storage; physical cleanup belongs to the owner-driven purge flow.
    await query(
      `UPDATE tenant_locks SET status = 'deleted', deleted_at = NOW() WHERE id = ?`,
      [lock.id]
    );
    await query(
      `UPDATE tenants SET is_archived = 1, archived_at = NOW() WHERE id = ?`,
      [lock.tenant_id]
    );
    await audit.record(
      {
        action: audit.ACTIONS.DELETE,
        entity: "tenant",
        entity_id: lock.tenant_id,
        summary: "Tenant archived after the trial grace period",
      },
      { tenant_id: lock.tenant_id }
    );
    events.emit("tenant.deleted", { tenantId: lock.tenant_id });
    deleted.push({ tenantId: lock.tenant_id });
  }

  return { deleted: deleted.length, tenants: deleted };
}

/**
 * Register the recurring job with the scheduler.
 * @param {object} [sched] the scheduler (injectable for the tests)
 */
function registerJob(sched = scheduler) {
  return sched.register(JOB_NAME, {
    everyMs: JOB_INTERVAL_MS,
    runOnStart: true,
    handler: async () => {
      const result = await enforceTrials();
      const deletions = await processScheduledDeletions();
      // The support access grants expire on their own.
      let expiredGrants = 0;
      try {
        const supportAccess = require("./support_access.service");
        expiredGrants = await supportAccess.expireGrants();
      } catch (error) {
        console.error("[trial-enforcement] could not expire the support grants:", error.message);
      }
      return { ...result, deletions: deletions.deleted, expiredGrants };
    },
  });
}

// Register the job when the service is loaded. Safe to call more than once.
try {
  registerJob();
} catch (error) {
  console.error("[trial-enforcement] could not register the job:", error.message);
}

module.exports = {
  GRACE_PERIOD_DAYS,
  JOB_INTERVAL_MS,
  JOB_NAME,
  LOCK_REASONS,
  isTrialExpired,
  getDeletionDate,
  getTenantLock,
  lockTenant,
  unlockTenant,
  notifyOwner,
  findExpiredTrials,
  enforceTrials,
  processScheduledDeletions,
  registerJob,
};
