const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSuperAdmin,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body, param, query } = require("../utils/validation");
const controller = require("../controllers/announcement.controller");

const router = Router();

/* -------------------------------------------------------------------------- */
/* Platform administration (declared first: the static prefix wins)            */
/* -------------------------------------------------------------------------- */

router.get(
  "/admin",
  isLoggedIn,
  isAuthenticated,
  isSuperAdmin,
  validate([
    query("isPublished").optional({ values: "falsy" }).isIn(["0", "1"]),
    query("targetType").optional({ values: "falsy" }).isIn(["all", "plan", "tenants"]),
    query("limit").optional({ values: "falsy" }).isInt({ min: 1, max: 200 }),
    query("offset").optional({ values: "falsy" }).isInt({ min: 0 }),
  ]),
  controller.listAll
);

router.post(
  "/admin",
  isLoggedIn,
  isAuthenticated,
  isSuperAdmin,
  validate([
    body("title").isString().trim().isLength({ min: 2, max: 255 }),
    body("body").isString().trim().isLength({ min: 1, max: 8000 }),
    body("displayType").optional({ values: "falsy" }).isIn(["banner", "modal"]),
    body("targetType").optional({ values: "falsy" }).isIn(["all", "plan", "tenants"]),
    body("targetPlanId").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("tenantIds").optional({ values: "falsy" }).isArray(),
    body("publishAt").optional({ values: "falsy" }).isISO8601(),
    body("expiresAt").optional({ values: "falsy" }).isISO8601(),
  ]),
  controller.create
);

router.get(
  "/admin/:id",
  isLoggedIn,
  isAuthenticated,
  isSuperAdmin,
  validate([param("id").isInt({ min: 1 }).withMessage("must be an announcement id")]),
  controller.getOne
);

router.post(
  "/admin/:id/publish",
  isLoggedIn,
  isAuthenticated,
  isSuperAdmin,
  validate([
    param("id").isInt({ min: 1 }).withMessage("must be an announcement id"),
    body("publish").optional({ values: "falsy" }).isBoolean(),
  ]),
  controller.publish
);

router.delete(
  "/admin/:id",
  isLoggedIn,
  isAuthenticated,
  isSuperAdmin,
  validate([param("id").isInt({ min: 1 }).withMessage("must be an announcement id")]),
  controller.remove
);

/* -------------------------------------------------------------------------- */
/* Tenant side                                                                  */
/* -------------------------------------------------------------------------- */

router.get(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.REPORTS_VIEW, PERMISSIONS.DASHBOARD_VIEW]),
  controller.listForTenant
);

router.post(
  "/:id/dismiss",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  // RBAC-READ-ONLY-POST: users dismiss their own announcement banner
  authorize([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.REPORTS_VIEW, PERMISSIONS.DASHBOARD_VIEW]),
  validate([param("id").isInt({ min: 1 }).withMessage("must be an announcement id")]),
  controller.dismiss
);

module.exports = router;
