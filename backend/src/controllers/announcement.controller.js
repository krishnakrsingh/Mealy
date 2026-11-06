/**
 * Platform announcements — HTTP layer.
 *
 * The tenant side reads the announcements that target it and dismisses them.
 * The super-admin side creates, publishes and deletes them.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const announcementService = require("../services/announcement.service");

/**
 * @param {Function} fn
 */
function handle(fn) {
  return asyncHandler(async (req, res, next) => {
    try {
      await fn(req, res, next);
    } catch (error) {
      if (error && error.status) throw error;
      console.error("[announcements]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

/**
 * Whether the caller is a platform administrator.
 * @param {object} req
 */
function isPlatformAdmin(req) {
  return req.user?.role === "superadmin";
}

/**
 * GET /api/v1/announcements
 * The announcements that target the tenant.
 */
exports.listForTenant = handle(async (req, res) => {
  const rows = await announcementService.listForTenant(req.user.tenant_id);
  return res.status(200).json({ success: true, data: rows });
});

/**
 * POST /api/v1/announcements/:id/dismiss
 * Dismiss an announcement for the tenant.
 */
exports.dismiss = handle(async (req, res) => {
  const result = await announcementService.dismiss({
    announcementId: req.params.id,
    tenantId: req.user.tenant_id,
    dismissedBy: req.user.username,
  });
  return res.status(200).json({ success: true, data: result });
});

/**
 * GET /api/v1/announcements/admin
 * Every announcement (super-admin only).
 */
exports.listAll = handle(async (req, res) => {
  if (!isPlatformAdmin(req)) {
    throw AppError.forbidden("SUPER_ADMIN_REQUIRED", "This endpoint is reserved to the platform administrators");
  }
  const result = await announcementService.listAnnouncements({
    isPublished: req.query.isPublished,
    targetType: req.query.targetType,
    limit: req.query.limit,
    offset: req.query.offset,
  });
  return res.status(200).json({ success: true, ...result });
});

/**
 * POST /api/v1/announcements/admin
 * Create an announcement (super-admin only).
 */
exports.create = handle(async (req, res) => {
  if (!isPlatformAdmin(req)) {
    throw AppError.forbidden("SUPER_ADMIN_REQUIRED", "This endpoint is reserved to the platform administrators");
  }
  const body = req.body || {};
  const announcement = await announcementService.createAnnouncement({
    title: body.title,
    body: body.body,
    displayType: body.displayType,
    targetType: body.targetType,
    targetPlanId: body.targetPlanId,
    tenantIds: body.tenantIds,
    publishAt: body.publishAt,
    expiresAt: body.expiresAt,
    createdBy: req.user.username,
    publish: Boolean(body.publish),
  });
  return res.status(201).json({ success: true, data: announcement });
});

/**
 * GET /api/v1/announcements/admin/:id
 */
exports.getOne = handle(async (req, res) => {
  if (!isPlatformAdmin(req)) {
    throw AppError.forbidden("SUPER_ADMIN_REQUIRED", "This endpoint is reserved to the platform administrators");
  }
  const announcement = await announcementService.getAnnouncement(req.params.id);
  return res.status(200).json({ success: true, data: announcement });
});

/**
 * POST /api/v1/announcements/admin/:id/publish
 * Publish (or unpublish) an announcement.
 */
exports.publish = handle(async (req, res) => {
  if (!isPlatformAdmin(req)) {
    throw AppError.forbidden("SUPER_ADMIN_REQUIRED", "This endpoint is reserved to the platform administrators");
  }
  const announcement = await announcementService.setPublished({
    announcementId: req.params.id,
    publish: req.body?.publish !== false,
    actor: req.user.username,
  });
  return res.status(200).json({ success: true, data: announcement });
});

/**
 * DELETE /api/v1/announcements/admin/:id
 */
exports.remove = handle(async (req, res) => {
  if (!isPlatformAdmin(req)) {
    throw AppError.forbidden("SUPER_ADMIN_REQUIRED", "This endpoint is reserved to the platform administrators");
  }
  const result = await announcementService.remove({
    announcementId: req.params.id,
    actor: req.user.username,
  });
  return res.status(200).json({ success: true, data: result });
});
