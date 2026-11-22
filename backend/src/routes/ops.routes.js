const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  isSuperAdmin,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, param, query } = require("../utils/validation");
const controller = require("../controllers/ops.controller");

const router = Router();

/**
 * A super-admin has no tenant, so the subscription check does not apply to
 * them. Tenant users must have an active subscription.
 */
const subscriptionForTenant = async (req, res, next) => {
  // A platform principal has no tenant, so subscription checks do not apply.
  // Require the claim to be tenant-free; a forged role claim that still carries
  // a tenant id falls through to the normal subscription check, and the
  // hardened isSuperAdmin guard below rejects it before any controller runs.
  if (req.user && req.user.role === "superadmin" && !req.user.tenant_id) {
    return next();
  }
  return isSubscriptionActive(req, res, next);
};

/**
 * Access rule: a super-admin sees the platform wide view, a tenant
 * administrator needs the SETTINGS scope.
 */
const opsAccess = (scopes) => async (req, res, next) => {
  // Never trust the role claim alone. Route principals that claim the
  // superadmin role through the hardened platform guard (which asserts there
  // is no tenant_id and that the account still exists). A forged claim is
  // rejected there instead of granting platform-wide access.
  if (req.user && req.user.role === "superadmin") {
    return isSuperAdmin(req, res, next);
  }
  return authorize(scopes)(req, res, next);
};

const auth = [isLoggedIn, isAuthenticated, subscriptionForTenant];

router.get("/health", ...auth, opsAccess([PERMISSIONS.SETTINGS_VIEW]), controller.health);

router.get(
  "/jobs",
  ...auth,
  opsAccess([PERMISSIONS.SETTINGS_VIEW]),
  validate([query("limit").optional({ values: "falsy" }).isInt({ min: 1, max: 100 })]),
  controller.listJobs
);

router.post(
  "/jobs/:name/run",
  ...auth,
  opsAccess([PERMISSIONS.SETTINGS_VIEW]),
  validate([param("name").isString().trim().isLength({ min: 1, max: 128 })]),
  controller.runJob
);

router.get(
  "/audit-logs",
  ...auth,
  opsAccess([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.REPORTS_VIEW]),
  validate([
    query("action").optional({ values: "falsy" }).isString().trim().isLength({ max: 50 }),
    query("entity").optional({ values: "falsy" }).isString().trim().isLength({ max: 64 }),
    query("username").optional({ values: "falsy" }).isString().trim().isLength({ max: 255 }),
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
    query("limit").optional({ values: "falsy" }).isInt({ min: 1, max: 200 }),
    query("offset").optional({ values: "falsy" }).isInt({ min: 0 }),
  ]),
  controller.listAuditLogs
);

router.get("/usage", ...auth, opsAccess([PERMISSIONS.SETTINGS_VIEW]), controller.usage);

router.get("/metrics", ...auth, opsAccess([PERMISSIONS.SETTINGS_VIEW]), controller.metrics);

module.exports = router;
