const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body, param, query, optionalString } = require("../utils/validation");
const controller = require("../controllers/staff_invite.controller");

const router = Router();

/* -------------------------------------------------------------------------- */
/* Public — the token is the credential, the invitee has no account yet        */
/* -------------------------------------------------------------------------- */

router.get(
  "/accept/:token",
  validate([param("token").isString().trim().isLength({ min: 10, max: 96 })]),
  controller.previewInvite
);

router.post(
  "/accept/:token",
  validate([
    param("token").isString().trim().isLength({ min: 10, max: 96 }),
    body("username").isString().trim().isLength({ min: 3, max: 255 }),
    body("password").isString().isLength({ min: 6, max: 128 }),
    body("name").optional({ values: "falsy" }).isString().trim().isLength({ max: 150 }),
    body("phone").optional({ values: "falsy" }).isString().trim().isLength({ max: 20 }),
    body("email").optional({ values: "falsy" }).isEmail().withMessage("must be a valid email"),
    body("designation").optional({ values: "falsy" }).isString().trim().isLength({ max: 50 }),
  ]),
  controller.acceptInvite
);

/* -------------------------------------------------------------------------- */
/* Authenticated                                                                */
/* -------------------------------------------------------------------------- */

router.get(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.STAFF_INVITE]),
  validate([
    query("status")
      .optional({ values: "falsy" })
      .isIn(["pending", "accepted", "revoked", "expired"]),
    query("page").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("perPage").optional({ values: "falsy" }).isInt({ min: 1, max: 100 }),
  ]),
  controller.listInvites
);

router.post(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.STAFF_INVITE]),
  validate([
    body("email").isEmail().withMessage("must be a valid email"),
    optionalString("name", { max: 150 }),
    body("role").optional({ values: "falsy" }).isIn(["admin", "user"]),
    body("role_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("scopes").optional({ values: "falsy" }).isArray({ max: 100 }),
    body("permission_codes").optional({ values: "falsy" }).isArray({ max: 500 }),
    body("expires_in_hours").optional({ values: "falsy" }).isInt({ min: 1, max: 8760 }),
  ]),
  controller.createInvite
);

router.post(
  "/expire-stale",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.STAFF_INVITE]),
  controller.expireStaleInvites
);

router.get(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.STAFF_INVITE]),
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.getInvite
);

router.post(
  "/:id/revoke",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.STAFF_INVITE]),
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.revokeInvite
);

module.exports = router;
