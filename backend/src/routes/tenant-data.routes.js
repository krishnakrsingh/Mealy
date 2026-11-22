/**
 * Tenant data lifecycle routes — export, purge and archive.
 *
 * Mounted at `/api/v1/tenant-data`.
 */

const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body } = require("../utils/validation");
const controller = require("../controllers/tenant_data.controller");

const router = Router();

const authenticate = [isLoggedIn, isAuthenticated, isSubscriptionActive];

/**
 * Read-only operations. They report the tenant name, its size and a purge
 * dry run, but never export data or change tenant state, so settings.view is
 * sufficient here.
 */
const viewGuard = [...authenticate, authorize([PERMISSIONS.SETTINGS_VIEW])];

/**
 * A full export reads EVERY tenant table, including the audit trail and the
 * credential/session stores. It must not be reachable with the plain
 * settings.view grant every manager holds. (The service additionally redacts
 * secret columns from the bundle.)
 */
const exportGuard = [...authenticate, authorize([PERMISSIONS.SETTINGS_AUDIT])];

/**
 * Purge/archive/unarchive change the state of the whole tenant. They need a
 * genuine administrative grant, not a read-level one; the service also
 * enforces the owner role level fail-closed for every caller.
 */
const ownerGuard = [
  ...authenticate,
  authorize(
    [PERMISSIONS.SETTINGS_ROLES, PERMISSIONS.STAFF_PERMISSIONS_MANAGE],
    { mode: "ALL" }
  ),
];

router.get("/status", ...viewGuard, controller.status);

router.get("/export", ...exportGuard, controller.exportBundle);

router.get("/purge/plan", ...viewGuard, controller.purgePlan);

router.post(
  "/purge",
  ...ownerGuard,
  validate([
    body("confirmation")
      .isString()
      .trim()
      .isLength({ min: 1, max: 95 })
      .withMessage("must be the exact name of the tenant"),
  ]),
  controller.purge
);

router.post(
  "/archive",
  ...ownerGuard,
  validate([
    body("note").optional({ values: "falsy" }).isString().trim().isLength({ max: 255 }),
  ]),
  controller.archive
);

router.post(
  "/unarchive",
  ...ownerGuard,
  validate([
    body("note").optional({ values: "falsy" }).isString().trim().isLength({ max: 255 }),
  ]),
  controller.unarchive
);

module.exports = router;
