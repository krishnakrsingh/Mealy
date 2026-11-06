/**
 * Platform announcements.
 *
 * A super-admin publishes an announcement; every targeted tenant sees it as a
 * banner or a modal. A tenant can dismiss it, and the dismissal is recorded
 * per tenant.
 *
 * Targeting:
 *   - all      every tenant
 *   - plan     every tenant on a given plan
 *   - tenants  an explicit list of tenants
 */

const { query, queryOne, withTransaction } = require("../db/pool");
const { AppError } = require("../utils/errors");
const audit = require("./audit.service");
const events = require("./events.service");

/** The display types. */
const DISPLAY_TYPES = ["banner", "modal"];

/** The target types. */
const TARGET_TYPES = ["all", "plan", "tenants"];

/**
 * Whether an announcement is inside its publish window.
 *
 * @param {object} announcement { is_published, publish_at, expires_at }
 * @param {number} [now] epoch ms
 * @returns {boolean}
 */
function isAnnouncementLive(announcement, now = Date.now()) {
  if (!announcement) return false;
  if (Number(announcement.is_published || 0) !== 1) return false;
  if (announcement.publish_at) {
    const publishAt = new Date(announcement.publish_at).getTime();
    if (Number.isFinite(publishAt) && Number(now) < publishAt) return false;
  }
  if (announcement.expires_at) {
    const expiresAt = new Date(announcement.expires_at).getTime();
    if (Number.isFinite(expiresAt) && Number(now) > expiresAt) return false;
  }
  return true;
}

/**
 * Whether an announcement targets a tenant.
 *
 * @param {object} announcement
 * @param {object} target { target_type, target_plan_id }
 * @param {number} tenantId
 * @param {number|null} tenantPlanId the plan of the tenant
 * @param {Set<number>} explicitTargets the explicit tenant ids
 * @returns {boolean}
 */
function targetsTenant(announcement, target, tenantId, tenantPlanId, explicitTargets) {
  if (!announcement || !target) return false;
  if (target.target_type === "all") return true;
  if (target.target_type === "plan") {
    return tenantPlanId !== null && tenantPlanId !== undefined && Number(target.target_plan_id) === Number(tenantPlanId);
  }
  if (target.target_type === "tenants") {
    return explicitTargets instanceof Set ? explicitTargets.has(Number(tenantId)) : false;
  }
  return false;
}

/**
 * Create an announcement.
 *
 * @param {object} params { title, body, displayType, targetType, targetPlanId, tenantIds, publishAt, expiresAt, createdBy, publish }
 */
async function createAnnouncement(params = {}) {
  const {
    title,
    body,
    displayType = "banner",
    targetType = "all",
    targetPlanId = null,
    tenantIds = [],
    publishAt = null,
    expiresAt = null,
    createdBy = null,
    publish = false,
  } = params;

  if (!title || !String(title).trim()) {
    throw AppError.badRequest("MISSING_TITLE", "A title is required");
  }
  if (!body || !String(body).trim()) {
    throw AppError.badRequest("MISSING_BODY", "A body is required");
  }
  if (!DISPLAY_TYPES.includes(displayType)) {
    throw AppError.badRequest("INVALID_DISPLAY_TYPE", `The display type must be one of ${DISPLAY_TYPES.join(", ")}`);
  }
  if (!TARGET_TYPES.includes(targetType)) {
    throw AppError.badRequest("INVALID_TARGET_TYPE", `The target type must be one of ${TARGET_TYPES.join(", ")}`);
  }
  if (targetType === "plan" && !targetPlanId) {
    throw AppError.badRequest("MISSING_PLAN", "A plan is required when the target is a plan");
  }
  if (targetType === "tenants" && (!Array.isArray(tenantIds) || tenantIds.length === 0)) {
    throw AppError.badRequest("MISSING_TENANTS", "At least one tenant is required");
  }

  const announcement = await withTransaction(async (conn) => {
    const [result] = await conn.query(
      `INSERT INTO announcements
        (title, body, display_type, target_type, target_plan_id, publish_at, expires_at, is_published, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        String(title).trim(),
        String(body).trim(),
        displayType,
        targetType,
        targetType === "plan" ? targetPlanId : null,
        publishAt,
        expiresAt,
        publish ? 1 : 0,
        createdBy,
      ]
    );
    const announcementId = result.insertId;

    if (targetType === "tenants") {
      for (const tenantId of tenantIds) {
        await conn.query(
          `INSERT INTO announcement_targets (announcement_id, tenant_id) VALUES (?, ?)
           ON DUPLICATE KEY UPDATE announcement_id = announcement_id`,
          [announcementId, tenantId]
        );
      }
    }

    const [rows] = await conn.query(
      `SELECT id, title, body, display_type, target_type, target_plan_id, publish_at, expires_at,
              is_published, created_by, created_at
         FROM announcements WHERE id = ?`,
      [announcementId]
    );
    return rows[0];
  });

  await audit.record(
    {
      action: audit.ACTIONS.CREATE,
      entity: "announcement",
      entity_id: announcement.id,
      summary: `Announcement created: ${title}`,
    },
    { username: createdBy }
  );

  events.emit("platform.announcement_created", { announcementId: announcement.id, publish });
  return announcement;
}

/**
 * Publish an announcement (or unpublish it).
 * @param {object} params { announcementId, publish, actor }
 */
async function setPublished(params = {}) {
  const { announcementId, publish = true, actor = null } = params;
  const announcement = await queryOne(
    "SELECT id, title FROM announcements WHERE id = ? LIMIT 1",
    [announcementId]
  );
  if (!announcement) throw AppError.notFound("ANNOUNCEMENT_NOT_FOUND", "The announcement was not found");

  await query("UPDATE announcements SET is_published = ? WHERE id = ?", [publish ? 1 : 0, announcementId]);

  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "announcement",
      entity_id: announcementId,
      summary: `Announcement ${publish ? "published" : "unpublished"}`,
    },
    { username: actor }
  );

  events.emit("platform.announcement_published", { announcementId, publish });
  return getAnnouncement(announcementId);
}

/**
 * One announcement (with its explicit targets).
 * @param {number} announcementId
 */
async function getAnnouncement(announcementId) {
  const announcement = await queryOne(
    `SELECT id, title, body, display_type, target_type, target_plan_id, publish_at, expires_at,
            is_published, created_by, created_at, updated_at
       FROM announcements WHERE id = ? LIMIT 1`,
    [announcementId]
  );
  if (!announcement) throw AppError.notFound("ANNOUNCEMENT_NOT_FOUND", "The announcement was not found");

  const targets = await query(
    "SELECT tenant_id FROM announcement_targets WHERE announcement_id = ?",
    [announcementId]
  );

  return { ...announcement, tenantIds: targets.map((row) => Number(row.tenant_id)) };
}

/**
 * All the announcements (the super-admin view).
 * @param {object} [filters]
 */
async function listAnnouncements(filters = {}) {
  const where = [];
  const params = [];
  if (filters.isPublished !== undefined && filters.isPublished !== null && filters.isPublished !== "") {
    where.push("is_published = ?");
    params.push(Number(filters.isPublished));
  }
  if (filters.targetType) {
    where.push("target_type = ?");
    params.push(filters.targetType);
  }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const limit = Math.min(Number(filters.limit) || 50, 200);
  const offset = Math.max(Number(filters.offset) || 0, 0);

  const rows = await query(
    `SELECT id, title, body, display_type, target_type, target_plan_id, publish_at, expires_at,
            is_published, created_by, created_at
       FROM announcements ${clause}
      ORDER BY id DESC LIMIT ${limit} OFFSET ${offset}`,
    params
  );
  const total = await queryOne(`SELECT COUNT(*) AS total FROM announcements ${clause}`, params);

  return { rows, total: total ? Number(total.total || 0) : 0, limit, offset };
}

/**
 * The announcements a tenant must see.
 * @param {number} tenantId
 * @param {number} [now]
 */
async function listForTenant(tenantId, now = Date.now()) {
  const tenant = await queryOne(
    `SELECT t.id, p.id AS plan_id
       FROM tenants t
       LEFT JOIN plans p ON p.payment_gateway_product_id = t.payment_gateway_product_id AND p.is_deleted = 0
      WHERE t.id = ? LIMIT 1`,
    [tenantId]
  );
  const tenantPlanId = tenant ? tenant.plan_id : null;

  const rows = await query(
    `SELECT a.id, a.title, a.body, a.display_type, a.target_type, a.target_plan_id,
            a.publish_at, a.expires_at, a.created_at
       FROM announcements a
      WHERE a.is_published = 1
        AND (a.publish_at IS NULL OR a.publish_at <= NOW())
        AND (a.expires_at IS NULL OR a.expires_at >= NOW())`,
    []
  );

  const explicit = await query(
    "SELECT announcement_id, tenant_id FROM announcement_targets WHERE tenant_id = ?",
    [tenantId]
  );
  const explicitByAnnouncement = new Map();
  for (const row of explicit) {
    const set = explicitByAnnouncement.get(Number(row.announcement_id)) || new Set();
    set.add(Number(row.tenant_id));
    explicitByAnnouncement.set(Number(row.announcement_id), set);
  }

  const dismissed = await query(
    "SELECT announcement_id FROM announcement_dismissals WHERE tenant_id = ?",
    [tenantId]
  );
  const dismissedIds = new Set(dismissed.map((row) => Number(row.announcement_id)));

  return rows
    .map((row) => ({
      id: Number(row.id),
      title: row.title,
      body: row.body,
      displayType: row.display_type,
      targetType: row.target_type,
      targetPlanId: row.target_plan_id,
      publishAt: row.publish_at,
      expiresAt: row.expires_at,
      createdAt: row.created_at,
      dismissed: dismissedIds.has(Number(row.id)),
    }))
    .filter((announcement) => {
      if (dismissedIds.has(announcement.id)) return false;
      const announcementTarget = {
        target_type: announcement.targetType,
        target_plan_id: announcement.targetPlanId,
      };
      return targetsTenant(
        announcementTarget,
        announcementTarget,
        tenantId,
        tenantPlanId,
        explicitByAnnouncement.get(announcement.id)
      );
    });
}

/**
 * Dismiss an announcement for a tenant.
 * @param {object} params { announcementId, tenantId, dismissedBy }
 */
async function dismiss(params = {}) {
  const { announcementId, tenantId, dismissedBy = null } = params;
  if (!announcementId || !tenantId) {
    throw AppError.badRequest("MISSING_DETAILS", "An announcement and a tenant are required");
  }

  await query(
    `INSERT INTO announcement_dismissals (announcement_id, tenant_id, dismissed_by)
     VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE dismissed_at = dismissed_at`,
    [announcementId, tenantId, dismissedBy]
  );

  return { announcementId: Number(announcementId), tenantId: Number(tenantId), dismissed: true };
}

/**
 * Delete an announcement.
 * @param {object} params { announcementId, actor }
 */
async function remove(params = {}) {
  const { announcementId, actor = null } = params;
  await query("DELETE FROM announcements WHERE id = ?", [announcementId]);
  await audit.record(
    {
      action: audit.ACTIONS.DELETE,
      entity: "announcement",
      entity_id: announcementId,
      summary: "Announcement deleted",
    },
    { username: actor }
  );
  return { id: Number(announcementId), deleted: true };
}

module.exports = {
  DISPLAY_TYPES,
  TARGET_TYPES,
  isAnnouncementLive,
  targetsTenant,
  createAnnouncement,
  setPublished,
  getAnnouncement,
  listAnnouncements,
  listForTenant,
  dismiss,
  remove,
};
