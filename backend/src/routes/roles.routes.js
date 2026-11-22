const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body, param, query, requiredString, optionalString } = require("../utils/validation");
const controller = require("../controllers/role.controller");

const router = Router();

/** Everyone may read the role catalogue of their own tenant. */
const READ_PERMISSIONS = [PERMISSIONS.SETTINGS_ROLES, PERMISSIONS.STAFF_ROLES_MANAGE, PERMISSIONS.STAFF_VIEW, PERMISSIONS.SETTINGS_VIEW];

/**
 * User-permission introspection reveals a staff member's full effective
 * permission set, direct grants and role assignments — sensitive reconnaissance
 * data. Only the account owner (self) or a role manager (settings.roles) may
 * read it; plain settings.view / staff.view are not enough (RBAC-17). The
 * role/permission catalogue itself stays readable via READ_PERMISSIONS.
 */
const authorizeSelfOrRoleManager = (req, res, next) => {
  const viewer = req.user?.username;
  const target = req.params?.username;
  if (
    viewer &&
    target &&
    String(viewer).trim().toLowerCase() === String(target).trim().toLowerCase()
  ) {
    return next();
  }
  return authorize([PERMISSIONS.SETTINGS_ROLES])(req, res, next);
};

/* -------------------------------------------------------------------------- */
/* Permission catalogue                                                        */
/* -------------------------------------------------------------------------- */

router.get(
  "/permissions",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([query("module").optional({ values: "falsy" }).isString().trim().isLength({ max: 64 })]),
  controller.listPermissions
);

router.get(
  "/permissions/:module",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([param("module").isString().trim().isLength({ min: 1, max: 64 })]),
  controller.listPermissionsByModule
);

/* -------------------------------------------------------------------------- */
/* Roles                                                                       */
/* -------------------------------------------------------------------------- */

router.get(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  controller.listRoles
);

router.get(
  "/defaults",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  controller.listDefaultRoles
);

router.get(
  "/users",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_ROLES]),
  controller.listUsers
);

router.get(
  "/users/:username",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorizeSelfOrRoleManager,
  validate([param("username").isString().trim().isLength({ min: 1, max: 255 })]),
  controller.getUserRoles
);

router.get(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.getRole
);

router.post(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_ROLES]),
  validate([
    requiredString("name", { min: 2, max: 64 }),
    optionalString("slug", { max: 64 }),
    optionalString("description", { max: 255 }),
    body("level").optional({ values: "falsy" }).isInt({ min: 0, max: 1000 }),
    body("permissionCodes")
      .optional({ values: "falsy" })
      .isArray({ max: 500 })
      .withMessage("must be an array of permission codes"),
  ]),
  controller.createRole
);

router.post(
  "/seed-defaults",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_ROLES]),
  controller.seedDefaultRoles
);

router.put(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_ROLES]),
  validate([
    param("id").isInt({ min: 1 }).withMessage("must be a positive integer"),
    body("name").optional({ values: "falsy" }).isString().trim().isLength({ min: 2, max: 64 }),
    body("slug").optional({ values: "falsy" }).isString().trim().isLength({ max: 64 }),
    body("description").optional({ values: "falsy" }).isString().trim().isLength({ max: 255 }),
    body("level").optional({ values: "falsy" }).isInt({ min: 0, max: 1000 }),
    body("isActive").optional({ values: "falsy" }).isBoolean(),
  ]),
  controller.updateRole
);

router.put(
  "/:id/permissions",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_ROLES]),
  validate([
    param("id").isInt({ min: 1 }).withMessage("must be a positive integer"),
    body("permissionCodes")
      .isArray({ max: 500 })
      .withMessage("must be an array of permission codes"),
  ]),
  controller.setRolePermissions
);

router.delete(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_ROLES]),
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.deleteRole
);

/* -------------------------------------------------------------------------- */
/* Role assignment                                                             */
/* -------------------------------------------------------------------------- */

router.post(
  "/users/:username",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_ROLES]),
  validate([
    param("username").isString().trim().isLength({ min: 1, max: 255 }),
    body("role_id").isInt({ min: 1 }).withMessage("must be a positive integer"),
  ]),
  controller.assignRole
);

router.put(
  "/users/:username/permissions",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_ROLES]),
  validate([
    param("username").isString().trim().isLength({ min: 1, max: 255 }),
    body("grant").optional({ values: "falsy" }).isArray({ max: 500 }),
    body("revoke").optional({ values: "falsy" }).isArray({ max: 500 }),
  ]),
  controller.setUserPermissions
);

router.delete(
  "/users/:username/:roleId",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_ROLES]),
  validate([
    param("username").isString().trim().isLength({ min: 1, max: 255 }),
    param("roleId").isInt({ min: 1 }).withMessage("must be a positive integer"),
  ]),
  controller.removeRole
);

module.exports = router;
