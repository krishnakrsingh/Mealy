/**
 * Notifications, preferences, templates and delivery logs — HTTP layer.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const notifications = require("../services/notification.service");
const templates = require("../services/notification_template.service");
const channels = require("../services/notification_channel.service");

/**
 * @param {Function} fn
 */
function handle(fn) {
  return asyncHandler(async (req, res, next) => {
    try {
      await fn(req, res, next);
    } catch (error) {
      if (error && error.status) throw error;
      if (error.status) throw error;
      console.error("[notifications]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

/**
 * GET /api/v1/notifications
 * Filters: type, severity, isRead, page, perPage.
 * `scope=mine` restricts the list to the caller.
 */
exports.listNotifications = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const username = req.query.scope === "mine" ? req.user.username : req.query.username;

  const result = await notifications.listNotifications(tenantId, {
    username,
    type: req.query.type,
    severity: req.query.severity,
    isRead: req.query.isRead,
    page: req.query.page,
    perPage: req.query.perPage,
  });

  return res.status(200).json({
    success: true,
    data: result.data,
    pagination: { page: result.page, perPage: result.perPage, total: result.total },
  });
});

/**
 * GET /api/v1/notifications/unread-count
 */
exports.unreadCount = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const username = req.query.scope === "all" ? null : req.user.username;
  const unread = await notifications.countUnread(tenantId, username);
  return res.status(200).json({ success: true, data: { unread } });
});

/**
 * POST /api/v1/notifications/:id/read
 */
exports.markRead = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const updated = await notifications.markRead(tenantId, req.params.id, req.user.username);
  return res.status(200).json({ success: true, data: { updated } });
});

/**
 * POST /api/v1/notifications/read-all
 */
exports.markAllRead = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const updated = await notifications.markAllRead(tenantId, req.user.username);
  return res.status(200).json({ success: true, data: { updated } });
});

/**
 * DELETE /api/v1/notifications/:id
 */
exports.deleteNotification = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  await notifications.deleteNotification(tenantId, req.params.id, req.user.username);
  return res.status(200).json({ success: true, data: { deleted: true, id: req.params.id } });
});

/**
 * POST /api/v1/notifications
 * Creates a notification for the given recipients.
 */
exports.createNotification = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const body = req.body || {};

  const recipients = Array.isArray(body.recipients)
    ? body.recipients
    : body.recipient
    ? [body.recipient]
    : [];

  const report = await notifications.notifyWithDelivery(tenantId, {
    type: body.type,
    eventKey: body.eventKey,
    severity: body.severity,
    title: body.title,
    body: body.body,
    recipients,
    entityType: body.entityType,
    entityId: body.entityId,
    actionUrl: body.actionUrl,
    channels: Array.isArray(body.channels) ? body.channels : [],
    variables: body.variables,
    dedupeKey: body.dedupeKey,
  });

  return res.status(201).json({
    success: true,
    data: {
      notificationIds: report.notificationIds,
      delivered: report.delivered,
      skipped: report.skipped,
      quota: report.quota,
    },
  });
});

/**
 * GET /api/v1/notifications/preferences
 */
exports.listPreferences = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const username = req.query.username || req.user.username;
  const data = await notifications.getPreferences(tenantId, username);
  return res.status(200).json({ success: true, data });
});

/**
 * PUT /api/v1/notifications/preferences
 */
exports.setPreference = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const body = req.body || {};
  const username = body.username || req.user.username;

  const data = await notifications.setPreference(
    tenantId,
    username,
    body.channel,
    body.eventKey,
    body.enabled !== false
  );

  return res.status(200).json({ success: true, data });
});

/**
 * DELETE /api/v1/notifications/preferences/:channel/:eventKey
 */
exports.deletePreference = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const username = req.query.username || req.user.username;
  const data = await notifications.deletePreference(
    tenantId,
    username,
    req.params.channel,
    req.params.eventKey
  );
  return res.status(200).json({ success: true, data });
});

/**
 * GET /api/v1/notifications/templates
 */
exports.listTemplates = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const catalogue = await templates.listCatalogue(tenantId);
  return res.status(200).json({ success: true, data: catalogue });
});

/**
 * POST /api/v1/notifications/templates
 */
exports.createTemplate = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const data = await templates.createTemplate(tenantId, req.body || {});
  return res.status(201).json({ success: true, data });
});

/**
 * PUT /api/v1/notifications/templates/:id
 */
exports.updateTemplate = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const data = await templates.updateTemplate(tenantId, req.params.id, req.body || {});
  return res.status(200).json({ success: true, data });
});

/**
 * DELETE /api/v1/notifications/templates/:id
 */
exports.deleteTemplate = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const data = await templates.deleteTemplate(tenantId, req.params.id);
  return res.status(200).json({ success: true, data });
});

/**
 * GET /api/v1/notifications/logs
 */
exports.listLogs = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await notifications.listLogs(tenantId, {
    channel: req.query.channel,
    status: req.query.status,
    eventKey: req.query.eventKey,
    recipient: req.query.recipient,
    from: req.query.from,
    to: req.query.to,
    page: req.query.page,
    perPage: req.query.perPage,
  });

  return res.status(200).json({
    success: true,
    data: result.data,
    pagination: { page: result.page, perPage: result.perPage, total: result.total },
  });
});

/**
 * GET /api/v1/notifications/channels
 * The channels available to the tenant, including the sandbox markers.
 */
exports.listChannels = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const data = await channels.getAvailableChannels(tenantId);
  return res.status(200).json({ success: true, data });
});

/**
 * GET /api/v1/notifications/usage
 * The monthly quota usage of the tenant.
 */
exports.getUsage = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const quota = await notifications.checkQuota(tenantId);
  return res.status(200).json({ success: true, data: quota });
});
