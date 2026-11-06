/**
 * Platform licences — HTTP layer.
 *
 * The super-admin issues a licence; the tenant reads its own licence,
 * verifies an (offline-issued) licence file and manages the white-label
 * offline edition branding.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const licenceService = require("../services/licence.service");

function handle(fn) {
  return asyncHandler(async (req, res, next) => {
    try {
      await fn(req, res, next);
    } catch (error) {
      if (error && error.status) throw error;
      console.error("[licence]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

function isPlatformAdmin(req) {
  return req.user?.role === "superadmin";
}

/**
 * POST /api/v1/platform/licence
 * Issue (and store) a signed licence for a tenant. Super-admin only.
 */
exports.issue = handle(async (req, res) => {
  if (!isPlatformAdmin(req)) {
    throw AppError.forbidden("SUPER_ADMIN_REQUIRED", "This endpoint is reserved to the platform administrators");
  }
  const body = req.body || {};
  const result = await licenceService.issueLicenceDB({
    tenantId: Number(body.tenant_id),
    plan: body.plan,
    expiry: body.expiry,
    allowedOutlets: body.allowed_outlets,
    features: body.features,
    issuedBy: req.user?.username || null,
  });
  return res.status(201).json({ success: true, data: result });
});

/**
 * GET /api/v1/platform/licence
 * The licence of the signed-in tenant, with its re-validated state.
 */
exports.getOwn = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const [licence, state] = await Promise.all([
    licenceService.getLicenceDB(tenantId),
    licenceService.getLicenceStateDB(tenantId),
  ]);
  return res.status(200).json({
    success: true,
    data: { licence: licence ? { ...licence, licence_key: licence.licence_key } : null, state },
  });
});

/**
 * POST /api/v1/platform/licence/verify
 * Verify a licence file (usually the offline edition syncing back) and, when
 * it holds, store the licence state on the tenant.
 */
exports.verify = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const state = await licenceService.verifyAndApplyDB({
    tenantId,
    licenceText: req.body?.licence,
    now: req.body?.now,
  });
  return res.status(200).json({ success: true, data: state });
});

/**
 * GET /api/v1/platform/licence/offline-branding
 * The white-label offline edition branding, served to the PWA.
 */
exports.getOfflineBranding = handle(async (req, res) => {
  const branding = await licenceService.getOfflineBrandingDB(req.user.tenant_id);
  return res.status(200).json({ success: true, data: branding });
});

/**
 * PUT /api/v1/platform/licence/offline-branding
 * Update the white-label offline edition branding of the tenant.
 */
exports.updateOfflineBranding = handle(async (req, res) => {
  const branding = await licenceService.upsertOfflineBrandingDB(req.user.tenant_id, req.body || {});
  return res.status(200).json({ success: true, data: branding });
});
