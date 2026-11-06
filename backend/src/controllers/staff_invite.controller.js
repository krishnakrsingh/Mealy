/**
 * Staff invitations — HTTP layer.
 *
 * Every route except the acceptance flow requires an authenticated staff
 * member. Accepting an invitation is the one public endpoint of this module:
 * the single-use token IS the credential, the invitee does not have an
 * account yet.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const staffInviteService = require("../services/staff_invite.service");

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
      console.error("[staff-invites]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

/**
 * GET /api/v1/staff-invites
 */
exports.listInvites = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await staffInviteService.listInvites(tenantId, {
    status: req.query.status,
    page: req.query.page,
    perPage: req.query.perPage,
  });
  return res.status(200).json({ success: true, data: result.rows, pagination: result.pagination });
});

/**
 * GET /api/v1/staff-invites/:id
 */
exports.getInvite = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const invite = await staffInviteService.getInvite(tenantId, req.params.id);
  return res.status(200).json({ success: true, data: invite });
});

/**
 * POST /api/v1/staff-invites
 */
exports.createInvite = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const payload = {
    email: req.body?.email,
    name: req.body?.name,
    role: req.body?.role,
    roleId: req.body?.role_id ?? req.body?.roleId ?? null,
    scopes: req.body?.scopes,
    permissionCodes: req.body?.permission_codes ?? req.body?.permissionCodes,
    expiresInHours: req.body?.expires_in_hours ?? req.body?.expiresInHours,
  };

  const invite = await staffInviteService.createInvite(tenantId, payload, {
    username: req.user.username,
    role: req.user.role,
    ip: req.ip,
    userAgent: req.get("user-agent"),
  });

  return res.status(201).json({ success: true, data: invite });
});

/**
 * POST /api/v1/staff-invites/:id/revoke
 */
exports.revokeInvite = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const invite = await staffInviteService.revokeInvite(tenantId, req.params.id, {
    username: req.user.username,
    role: req.user.role,
    ip: req.ip,
    userAgent: req.get("user-agent"),
  });
  return res.status(200).json({ success: true, data: invite });
});

/**
 * GET /api/v1/staff-invites/accept/:token
 * Public: lets the invitee see the invitation before signing up.
 */
exports.previewInvite = handle(async (req, res) => {
  const invite = await staffInviteService.getInviteByToken(req.params.token);
  if (!invite) throw AppError.notFound("INVITE_NOT_FOUND", "Invitation not found");

  return res.status(200).json({
    success: true,
    data: {
      email: invite.email,
      name: invite.name,
      role: invite.role,
      status: invite.status,
      expires_at: invite.expires_at,
      usable: staffInviteService.isInviteUsable(invite),
    },
  });
});

/**
 * POST /api/v1/staff-invites/accept/:token
 * Public: creates the account and assigns the role / scopes.
 */
exports.acceptInvite = handle(async (req, res) => {
  const outcome = await staffInviteService.acceptInvite(req.params.token, {
    username: req.body?.username,
    password: req.body?.password,
    name: req.body?.name,
    phone: req.body?.phone,
    email: req.body?.email,
    designation: req.body?.designation,
  });

  return res.status(201).json({ success: true, data: outcome });
});

/**
 * POST /api/v1/staff-invites/expire-stale
 */
exports.expireStaleInvites = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const outcome = await staffInviteService.expireStaleInvites(tenantId);
  return res.status(200).json({ success: true, data: outcome });
});
