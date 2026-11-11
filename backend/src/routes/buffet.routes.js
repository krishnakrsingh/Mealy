/**
 * Buffet menus & sessions — mounted at /api/v1/buffet
 */

const { Router } = require("express");
const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const {
  validate,
  body,
  param,
  query,
  requiredString,
  optionalString,
} = require("../utils/validation");
const controller = require("../controllers/buffet.controller");

const router = Router();

const READ_PERMISSIONS = [PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.INVENTORY_ITEMS_MANAGE];
const WRITE_PERMISSIONS = [PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.INVENTORY_ITEMS_MANAGE, PERMISSIONS.ORDERS_VIEW];

const idParam = param("id").isInt({ min: 1 }).withMessage("must be a positive integer");

/* -------------------------------------------------------------------------- */
/* Menus                                                                       */
/* -------------------------------------------------------------------------- */

router.get(
  "/menus",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([query("is_active").optional({ values: "falsy" }).isBoolean()]),
  controller.listMenus
);

router.get(
  "/menus/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([idParam]),
  controller.getMenu
);

router.post(
  "/menus",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    requiredString("name", { min: 2, max: 200 }),
    body("price_per_cover").isFloat({ min: 0 }).withMessage("must be a positive number"),
    body("is_active").optional({ values: "falsy" }).isBoolean(),
    optionalString("notes", { max: 500 }),
    body("items").optional({ values: "falsy" }).isArray(),
    body("items.*.inventory_item_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("items.*.expected_per_cover").optional({ values: "falsy" }).isFloat({ min: 0 }),
  ]),
  controller.createMenu
);

router.put(
  "/menus/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    idParam,
    body("name").optional({ values: "falsy" }).isString().trim().isLength({ min: 2, max: 200 }),
    body("price_per_cover").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("is_active").optional({ values: "falsy" }).isBoolean(),
    optionalString("notes", { max: 500 }),
    body("items").optional({ values: "falsy" }).isArray(),
  ]),
  controller.updateMenu
);

/* -------------------------------------------------------------------------- */
/* Sessions                                                                    */
/* -------------------------------------------------------------------------- */

router.get(
  "/sessions",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([
    query("status").optional({ values: "falsy" }).isIn(["open", "closed", "cancelled", "all"]),
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
  ]),
  controller.listSessions
);

router.get(
  "/sessions/report",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
    query("buffet_menu_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.sessionReport
);

router.get(
  "/sessions/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([idParam]),
  controller.getSession
);

router.post(
  "/sessions",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    body("buffet_menu_id").isInt({ min: 1 }).withMessage("must be a positive integer"),
    body("expected_covers").optional({ values: "falsy" }).isInt({ min: 0 }),
    body("location_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.openSession
);

router.post(
  "/sessions/:id/covers",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([idParam, body("actual_covers").isInt({ min: 0 }).withMessage("must be a positive integer")]),
  controller.recordCovers
);

router.post(
  "/sessions/:id/close",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    idParam,
    body("actual_covers").optional({ values: "falsy" }).isInt({ min: 0 }),
    body("consumption").optional({ values: "falsy" }).isArray(),
    body("consumption.*.inventory_item_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("consumption.*.actual_quantity").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("consumption.*.unit_cost").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("revenue").optional({ values: "falsy" }).isFloat({ min: 0 }),
  ]),
  controller.closeSession
);

module.exports = router;
