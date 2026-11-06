/**
 * Support desk + support-access grants — HTTP layer.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const supportService = require("../services/support.service");
const supportAccess = require("../services/support_access.service");
const audit = require("../services/audit.service");

/**
 * @param {Function} fn
 */
function handle(fn) {
  return asyncHandler(async (req, res, next) => {
    try {
      await fn(req, res, next);
    } catch (error) {
      if (error && error.status) throw error;
      console.error("[support]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

/**
 * Whether the caller is a platform administrator (a super-admin).
 * @param {object} req
 */
function isPlatformAdmin(req) {
  return req.user?.role === "superadmin";
}

/**
 * POST /api/v1/support/contact
 * The public contact form of the marketing site. It opens a PLATFORM
 * conversation (no tenant) that lands in the support queue.
 */
exports.createPlatformMessage = handle(async (req, res) => {
  const body = req.body || {};
  const name = String(body.name || "").trim();
  const email = String(body.email || "").trim();
  const message = String(body.message || "").trim();

  if (!message) {
    throw AppError.badRequest("MISSING_BODY", "A message is required");
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw AppError.badRequest("INVALID_EMAIL", "The e-mail address is not valid");
  }

  const details = [
    name ? `Name: ${name}` : null,
    email ? `E-mail: ${email}` : null,
    body.phone ? `Phone: ${body.phone}` : null,
    body.restaurant ? `Restaurant: ${body.restaurant}` : null,
  ]
    .filter(Boolean)
    .join("\n");

  const conversation = await supportService.createConversation({
    tenantId: null,
    platform: true,
    subject: String(body.subject || "Contact form").trim().slice(0, 255),
    body: details ? `${details}\n\n${message}` : message,
    category: "contact",
    priority: "normal",
    createdBy: email || name || null,
  });

  return res.status(201).json({ success: true, data: { id: conversation.id } });
});

/* -------------------------------------------------------------------------- */
/* Conversations                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/support/conversations
 * The conversations of the tenant (the whole queue for a super-admin).
 */
exports.listConversations = handle(async (req, res) => {
  const tenantId = isPlatformAdmin(req) && req.query.all === "true" ? null : req.user.tenant_id;
  const result = await supportService.listConversations(tenantId, {
    status: req.query.status,
    priority: req.query.priority,
    search: req.query.search,
    limit: req.query.limit,
    offset: req.query.offset,
  });
  return res.status(200).json({ success: true, ...result });
});

/**
 * GET /api/v1/support/conversations/:id
 */
exports.getConversation = handle(async (req, res) => {
  const tenantId = isPlatformAdmin(req) ? null : req.user.tenant_id;
  const conversation = await supportService.getConversation(req.params.id, tenantId);
  return res.status(200).json({ success: true, data: conversation });
});

/**
 * POST /api/v1/support/conversations
 * Open a conversation.
 */
exports.createConversation = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const conversation = await supportService.createConversation({
    tenantId,
    subject: req.body?.subject,
    body: req.body?.body,
    category: req.body?.category,
    priority: req.body?.priority,
    createdBy: req.user.username,
  });
  return res.status(201).json({ success: true, data: conversation });
});

/**
 * POST /api/v1/support/conversations/:id/messages
 * Post a message. A super-admin replies as the support team.
 */
exports.postMessage = handle(async (req, res) => {
  const platformAdmin = isPlatformAdmin(req);
  const tenantId = platformAdmin ? null : req.user.tenant_id;
  const message = await supportService.postMessage({
    conversationId: req.params.id,
    tenantId,
    senderType: platformAdmin ? "support" : "tenant",
    senderId: req.user.username,
    body: req.body?.body,
    attachments: req.body?.attachments || [],
  });
  return res.status(201).json({ success: true, data: message });
});

/**
 * PATCH /api/v1/support/conversations/:id/status
 */
exports.setStatus = handle(async (req, res) => {
  const platformAdmin = isPlatformAdmin(req);
  const tenantId = platformAdmin ? null : req.user.tenant_id;
  const conversation = await supportService.setStatus({
    conversationId: req.params.id,
    status: req.body?.status,
    tenantId,
    actor: req.user.username,
    assignedTo: req.body?.assignedTo,
  });
  return res.status(200).json({ success: true, data: conversation });
});

/**
 * POST /api/v1/support/conversations/:id/read
 */
exports.markRead = handle(async (req, res) => {
  const tenantId = isPlatformAdmin(req) ? null : req.user.tenant_id;
  const result = await supportService.markRead({
    conversationId: req.params.id,
    tenantId,
    reader: isPlatformAdmin(req) ? "support" : "tenant",
  });
  return res.status(200).json({ success: true, data: result });
});

/**
 * GET /api/v1/support/unread
 */
exports.getUnreadCount = handle(async (req, res) => {
  const count = await supportService.getUnreadCount(req.user.tenant_id);
  return res.status(200).json({ success: true, data: { unread: count } });
});

/* -------------------------------------------------------------------------- */
/* Support access grants                                                         */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/support/access-grants
 * The support access grants of the tenant.
 */
exports.listGrants = handle(async (req, res) => {
  const rows = await supportAccess.listGrants(req.user.tenant_id, {
    status: req.query.status,
    limit: req.query.limit,
  });
  return res.status(200).json({ success: true, data: rows });
});

/**
 * POST /api/v1/support/access-grants
 * Grant temporary administrator access to a named support user.
 */
exports.createGrant = handle(async (req, res) => {
  const grant = await supportAccess.grantAccess({
    tenantId: req.user.tenant_id,
    supportUsername: req.body?.supportUsername,
    grantedBy: req.user.username,
    expiresAt: req.body?.expiresAt || null,
    hours: req.body?.hours || 24,
    reason: req.body?.reason || null,
    scope: req.body?.scope || "admin",
  });
  return res.status(201).json({ success: true, data: grant });
});

/**
 * DELETE /api/v1/support/access-grants/:id
 * Revoke a grant.
 */
exports.revokeGrant = handle(async (req, res) => {
  const result = await supportAccess.revokeAccess({
    grantId: req.params.id,
    revokedBy: req.user.username,
    tenantId: req.user.tenant_id,
  });
  return res.status(200).json({ success: true, data: result });
});

/**
 * GET /api/v1/support/access-grants/:id/actions
 * The actions taken under a grant.
 */
exports.listGrantActions = handle(async (req, res) => {
  const grant = await supportAccess.listGrants(req.user.tenant_id, { limit: 200 }).then(async (rows) => {
    const match = rows.find((row) => Number(row.id) === Number(req.params.id));
    return match;
  });
  if (!grant) throw AppError.notFound("GRANT_NOT_FOUND", "The support access grant was not found");

  const actions = await supportAccess.listActions(req.params.id, { limit: req.query.limit });
  return res.status(200).json({ success: true, data: actions });
});
