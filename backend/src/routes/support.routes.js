const { Router } = require("express");

const { isLoggedIn, isAuthenticated, isSubscriptionActive, authorize } = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body, param, query } = require("../utils/validation");
const controller = require("../controllers/support.controller");

const router = Router();

/* -------------------------------------------------------------------------- */
/* Public                                                                       */
/* -------------------------------------------------------------------------- */

router.post(
  "/contact",
  validate([
    body("name").optional({ values: "falsy" }).isString().trim().isLength({ max: 150 }),
    body("email").optional({ values: "falsy" }).isString().trim().isLength({ max: 255 }),
    body("phone").optional({ values: "falsy" }).isString().trim().isLength({ max: 20 }),
    body("restaurant").optional({ values: "falsy" }).isString().trim().isLength({ max: 150 }),
    body("subject").optional({ values: "falsy" }).isString().trim().isLength({ max: 255 }),
    body("message").isString().trim().isLength({ min: 1, max: 8000 }),
  ]),
  controller.createPlatformMessage
);

/* -------------------------------------------------------------------------- */
/* Support access grants (declared first: they have a static prefix)          */
/* -------------------------------------------------------------------------- */

router.get(
  "/access-grants",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_VIEW]),
  validate([query("status").optional({ values: "falsy" }).isIn(["active", "expired", "revoked"])]),
  controller.listGrants
);

router.post(
  "/access-grants",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  // Creating a grant confers real administrator access — require a genuine
  // administrative grant (both permissions), not the read-level settings.view
  // every manager holds. Mirrors the owner guard in tenant-data.routes.js.
  authorize([PERMISSIONS.SETTINGS_ROLES, PERMISSIONS.STAFF_PERMISSIONS_MANAGE], { mode: "ALL" }),
  validate([
    body("supportUsername").isString().trim().isLength({ min: 3, max: 255 }),
    body("hours").optional({ values: "falsy" }).isInt({ min: 1, max: 720 }),
    body("expiresAt").optional({ values: "falsy" }).isISO8601().withMessage("must be an ISO date"),
    body("scope").optional({ values: "falsy" }).isIn(["viewer", "admin"]),
    body("reason").optional({ values: "falsy" }).isString().trim().isLength({ max: 500 }),
  ]),
  controller.createGrant
);

router.delete(
  "/access-grants/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  // Revoking a grant is a privileged, privilege-changing write — same guard as creation.
  authorize([PERMISSIONS.SETTINGS_ROLES, PERMISSIONS.STAFF_PERMISSIONS_MANAGE], { mode: "ALL" }),
  validate([param("id").isInt({ min: 1 }).withMessage("must be a grant id")]),
  controller.revokeGrant
);

router.get(
  "/access-grants/:id/actions",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_VIEW]),
  validate([param("id").isInt({ min: 1 }).withMessage("must be a grant id")]),
  controller.listGrantActions
);

/* -------------------------------------------------------------------------- */
/* Conversations                                                                 */
/* -------------------------------------------------------------------------- */

router.get(
  "/unread",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_VIEW]),
  controller.getUnreadCount
);

router.get(
  "/conversations",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_VIEW]),
  validate([
    query("status").optional({ values: "falsy" }).isIn(["open", "pending", "resolved", "closed"]),
    query("priority").optional({ values: "falsy" }).isIn(["low", "normal", "high", "urgent"]),
    query("limit").optional({ values: "falsy" }).isInt({ min: 1, max: 200 }),
    query("offset").optional({ values: "falsy" }).isInt({ min: 0 }),
  ]),
  controller.listConversations
);

router.post(
  "/conversations",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_GENERAL]),
  validate([
    body("subject").isString().trim().isLength({ min: 3, max: 255 }),
    body("body").isString().trim().isLength({ min: 1, max: 8000 }),
    body("priority").optional({ values: "falsy" }).isIn(["low", "normal", "high", "urgent"]),
    body("category").optional({ values: "falsy" }).isString().trim().isLength({ max: 64 }),
  ]),
  controller.createConversation
);

router.get(
  "/conversations/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_VIEW]),
  validate([param("id").isInt({ min: 1 }).withMessage("must be a conversation id")]),
  controller.getConversation
);

router.post(
  "/conversations/:id/messages",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_GENERAL]),
  validate([
    param("id").isInt({ min: 1 }).withMessage("must be a conversation id"),
    body("body").isString().trim().isLength({ min: 1, max: 8000 }),
  ]),
  controller.postMessage
);

router.patch(
  "/conversations/:id/status",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_GENERAL]),
  validate([
    param("id").isInt({ min: 1 }).withMessage("must be a conversation id"),
    body("status").isIn(["open", "pending", "resolved", "closed"]),
  ]),
  controller.setStatus
);

router.post(
  "/conversations/:id/read",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_GENERAL]),
  validate([param("id").isInt({ min: 1 }).withMessage("must be a conversation id")]),
  controller.markRead
);

module.exports = router;
