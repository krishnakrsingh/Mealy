const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { SCOPES } = require("../config/user.config");
const { validate, body, param, query, requiredString, optionalString } = require("../utils/validation");
const controller = require("../controllers/role.controller");

const router = Router();

/** Everyone may read the role catalogue of their own tenant. */
const READ_SCOPES = [SCOPES.SETTINGS, SCOPES.ORDERS, SCOPES.POS];

/* -------------------------------------------------------------------------- */
/* Permission catalogue                                                        */
/* -------------------------------------------------------------------------- */

router.get(
  "/permissions",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_SCOPES),
  validate([query("module").optional({ values: "falsy" }).isString().trim().isLength({ max: 64 })]),
  controller.listPermissions
);

router.get(
  "/permissions/:module",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_SCOPES),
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
  authorize(READ_SCOPES),
  controller.listRoles
);

router.get(
  "/defaults",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_SCOPES),
  controller.listDefaultRoles
);

router.get(
  "/users",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.SETTINGS]),
  controller.listUsers
);

router.get(
  "/users/:username",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.SETTINGS]),
  validate([param("username").isString().trim().isLength({ min: 1, max: 255 })]),
  controller.getUserRoles
);

router.get(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_SCOPES),
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.getRole
);

router.post(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.SETTINGS]),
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
  authorize([SCOPES.SETTINGS]),
  controller.seedDefaultRoles
);

router.put(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.SETTINGS]),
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
  authorize([SCOPES.SETTINGS]),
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
  authorize([SCOPES.SETTINGS]),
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
  authorize([SCOPES.SETTINGS]),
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
  authorize([SCOPES.SETTINGS]),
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
  authorize([SCOPES.SETTINGS]),
  validate([
    param("username").isString().trim().isLength({ min: 1, max: 255 }),
    param("roleId").isInt({ min: 1 }).withMessage("must be a positive integer"),
  ]),
  controller.removeRole
);

module.exports = router;
