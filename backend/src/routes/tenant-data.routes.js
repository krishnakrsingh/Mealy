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

/** The guard chain of every route of this area. */
const guard = [isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([PERMISSIONS.SETTINGS_VIEW])];

router.get("/status", ...guard, controller.status);

router.get("/export", ...guard, controller.exportBundle);

router.get("/purge/plan", ...guard, controller.purgePlan);

router.post(
  "/purge",
  ...guard,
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
  ...guard,
  validate([
    body("note").optional({ values: "falsy" }).isString().trim().isLength({ max: 255 }),
  ]),
  controller.archive
);

router.post(
  "/unarchive",
  ...guard,
  validate([
    body("note").optional({ values: "falsy" }).isString().trim().isLength({ max: 255 }),
  ]),
  controller.unarchive
);

module.exports = router;
