const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { SCOPES } = require("../config/user.config");
const { validate, param, query } = require("../utils/validation");
const controller = require("../controllers/audit.controller");

const router = Router();

router.get(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.SETTINGS, SCOPES.REPORTS]),
  validate([
    query("action").optional({ values: "falsy" }).isString().trim().isLength({ max: 50 }),
    query("entity").optional({ values: "falsy" }).isString().trim().isLength({ max: 64 }),
    query("entityId").optional({ values: "falsy" }).isString().trim().isLength({ max: 128 }),
    query("username").optional({ values: "falsy" }).isString().trim().isLength({ max: 255 }),
    query("role").optional({ values: "falsy" }).isString().trim().isLength({ max: 50 }),
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
    query("search").optional({ values: "falsy" }).isString().trim().isLength({ max: 200 }),
    query("sort")
      .optional({ values: "falsy" })
      .isIn(["created_at", "action", "entity", "username", "role", "id"]),
    query("order").optional({ values: "falsy" }).isIn(["asc", "desc"]),
    query("page").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("perPage").optional({ values: "falsy" }).isInt({ min: 1, max: 200 }),
  ]),
  controller.listAuditLogs
);

router.get(
  "/filters",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.SETTINGS, SCOPES.REPORTS]),
  controller.listAuditFilters
);

router.get(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.SETTINGS, SCOPES.REPORTS]),
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.getAuditLog
);

module.exports = router;
