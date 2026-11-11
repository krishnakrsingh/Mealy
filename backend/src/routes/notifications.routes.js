const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body, param, query } = require("../utils/validation");
const controller = require("../controllers/notification.controller");

const router = Router();

const auth = [isLoggedIn, isAuthenticated, isSubscriptionActive];
const settingsScope = authorize([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.REPORTS_VIEW]);

// --- Inbox ------------------------------------------------------------------
router.get(
  "/",
  ...auth,
  settingsScope,
  validate([
    query("type").optional({ values: "falsy" }).isString().trim().isLength({ max: 64 }),
    query("severity").optional({ values: "falsy" }).isIn(["info", "success", "warning", "error"]),
    query("isRead").optional({ values: "falsy" }).isIn(["0", "1", "true", "false"]),
    query("username").optional({ values: "falsy" }).isString().trim().isLength({ max: 255 }),
    query("scope").optional({ values: "falsy" }).isIn(["mine", "all", "tenant"]),
    query("page").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("perPage").optional({ values: "falsy" }).isInt({ min: 1, max: 100 }),
  ]),
  controller.listNotifications
);

router.get("/unread-count", ...auth, settingsScope, controller.unreadCount);

router.get("/channels", ...auth, settingsScope, controller.listChannels);

router.get("/usage", ...auth, settingsScope, controller.getUsage);

router.post(
  "/read-all",
  ...auth,
  settingsScope,
  controller.markAllRead
);

router.post(
  "/:id/read",
  ...auth,
  settingsScope,
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.markRead
);

router.delete(
  "/:id",
  ...auth,
  settingsScope,
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.deleteNotification
);

// --- Manual creation --------------------------------------------------------
router.post(
  "/",
  ...auth,
  settingsScope,
  validate([
    body("type").isString().trim().isLength({ min: 1, max: 64 }),
    body("title").optional({ values: "falsy" }).isString().trim().isLength({ max: 255 }),
    body("body").optional({ values: "falsy" }).isString().isLength({ max: 4000 }),
    body("severity").optional({ values: "falsy" }).isIn(["info", "success", "warning", "error"]),
    body("eventKey").optional({ values: "falsy" }).isString().trim().isLength({ max: 96 }),
    body("entityType").optional({ values: "falsy" }).isString().trim().isLength({ max: 64 }),
    body("entityId").optional({ values: "falsy" }).isString().trim().isLength({ max: 64 }),
    body("actionUrl").optional({ values: "falsy" }).isString().trim().isLength({ max: 500 }),
    body("recipients").optional({ values: "falsy" }).isArray({ max: 200 }),
    body("channels").optional({ values: "falsy" }).isArray({ max: 5 }),
  ]),
  controller.createNotification
);

// --- Preferences ------------------------------------------------------------
router.get("/preferences", ...auth, settingsScope, controller.listPreferences);

router.put(
  "/preferences",
  ...auth,
  settingsScope,
  validate([
    body("channel").isIn(["in_app", "email", "sms", "whatsapp", "push"]),
    body("eventKey").optional({ values: "falsy" }).isString().trim().isLength({ max: 96 }),
    body("enabled").optional({ values: "falsy" }).isBoolean(),
    body("username").optional({ values: "falsy" }).isString().trim().isLength({ max: 255 }),
  ]),
  controller.setPreference
);

router.delete(
  "/preferences/:channel/:eventKey",
  ...auth,
  settingsScope,
  validate([
    param("channel").isIn(["in_app", "email", "sms", "whatsapp", "push"]),
    param("eventKey").isString().trim().isLength({ max: 96 }),
  ]),
  controller.deletePreference
);

// --- Templates --------------------------------------------------------------
router.get("/templates", ...auth, settingsScope, controller.listTemplates);

router.post(
  "/templates",
  ...auth,
  settingsScope,
  validate([
    body("event_key").isString().trim().isLength({ min: 1, max: 96 }),
    body("channel").optional({ values: "falsy" }).isIn(["in_app", "email", "sms", "whatsapp", "push"]),
    body("name").optional({ values: "falsy" }).isString().trim().isLength({ max: 150 }),
    body("subject_template").optional({ values: "falsy" }).isString().isLength({ max: 500 }),
    body("body_template").optional({ values: "falsy" }).isString().isLength({ max: 20000 }),
    body("is_active").optional({ values: "falsy" }).isBoolean(),
  ]),
  controller.createTemplate
);

router.put(
  "/templates/:id",
  ...auth,
  settingsScope,
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.updateTemplate
);

router.delete(
  "/templates/:id",
  ...auth,
  settingsScope,
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.deleteTemplate
);

// --- Delivery logs ----------------------------------------------------------
router.get(
  "/logs",
  ...auth,
  settingsScope,
  validate([
    query("channel").optional({ values: "falsy" }).isIn(["in_app", "email", "sms", "whatsapp", "push"]),
    query("status").optional({ values: "falsy" }).isIn(["queued", "sent", "delivered", "failed", "suppressed"]),
    query("eventKey").optional({ values: "falsy" }).isString().trim().isLength({ max: 96 }),
    query("recipient").optional({ values: "falsy" }).isString().trim().isLength({ max: 255 }),
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
    query("page").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("perPage").optional({ values: "falsy" }).isInt({ min: 1, max: 200 }),
  ]),
  controller.listLogs
);

module.exports = router;
