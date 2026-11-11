/**
 * Menu channel routes — the menus of a tenant and their dishes.
 *
 * Every route is tenant scoped: the tenant always comes from the access token.
 */

const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body, param } = require("../utils/validation");
const controller = require("../controllers/menu_channel.controller");

const router = Router();

const staff = [isLoggedIn, isAuthenticated, isSubscriptionActive];
const scopes = authorize([PERMISSIONS.POS_ACCESS, PERMISSIONS.SETTINGS_VIEW]);

/* -------------------------------------------------------------------------- */
/* Validators                                                                  */
/* -------------------------------------------------------------------------- */

const clock = (field) =>
  body(field)
    .optional({ values: "falsy" })
    .isString()
    .matches(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/)
    .withMessage("must be a HH:MM time");

const days = (field) =>
  body(field)
    .optional({ values: "falsy" })
    .custom((value) => {
      const list = Array.isArray(value) ? value : String(value).split(",");
      const valid = list.every((entry) => {
        if (typeof entry === "number") return entry >= 0 && entry <= 6;
        return /^(sun|mon|tue|wed|thu|fri|sat)$/i.test(String(entry).trim());
      });
      if (!valid) throw new Error("must be a list of weekdays (0-6 or mon..sun)");
      return true;
    });

/* -------------------------------------------------------------------------- */
/* The channel extension of the POS bootstrap                                  */
/* -------------------------------------------------------------------------- */

router.get("/active", ...staff, scopes, controller.resolveActive);
router.get("/pos-init", ...staff, scopes, controller.posInit);
router.get("/takeaway", ...staff, scopes, controller.getTakeawayMenu);
router.get("/takeaway/orders", ...staff, scopes, controller.listTakeawayOrders);
router.patch(
  "/takeaway/orders/:id/state",
  ...staff,
  scopes,
  validate([
    param("id").isInt({ min: 1 }),
    body("state").isString().isIn(["new", "preparing", "ready", "collected"]),
  ]),
  controller.updateTakeawayOrderState
);
router.get("/channel-settings", ...staff, scopes, controller.getChannelSettings);
router.put(
  "/channel-settings",
  ...staff,
  scopes,
  validate([
    body("waiter_mode").optional().isBoolean(),
    body("kiosk_mode").optional().isBoolean(),
    body("touch_mode").optional().isBoolean(),
    body("kiosk_session_ttl_minutes").optional().isInt({ min: 1, max: 1440 }),
    body("kiosk_idle_timeout_seconds").optional().isInt({ min: 15, max: 3600 }),
    body("takeaway_packing_charge").optional().isFloat({ min: 0 }),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 0 }),
  ]),
  controller.updateChannelSettings
);

/* -------------------------------------------------------------------------- */
/* Menus                                                                       */
/* -------------------------------------------------------------------------- */

router.get("/", ...staff, scopes, controller.listMenus);

router.post(
  "/",
  ...staff,
  scopes,
  validate([
    body("name").isString().trim().isLength({ min: 1, max: 120 }),
    body("code").optional({ values: "falsy" }).isString().isLength({ max: 40 }),
    body("description").optional({ values: "falsy" }).isString().isLength({ max: 255 }),
    clock("available_from"),
    clock("available_to"),
    days("available_days"),
    body("ends_on_next_day").optional().isBoolean(),
    body("is_active").optional().isBoolean(),
    body("sort_order").optional().isInt({ min: 0, max: 100000 }),
  ]),
  controller.createMenu
);

router.patch(
  "/:id",
  ...staff,
  scopes,
  validate([
    param("id").isInt({ min: 1 }),
    body("name").optional().isString().trim().isLength({ min: 1, max: 120 }),
    body("code").optional({ values: "falsy" }).isString().isLength({ max: 40 }),
    body("description").optional({ values: "falsy" }).isString().isLength({ max: 255 }),
    clock("available_from"),
    clock("available_to"),
    days("available_days"),
    body("ends_on_next_day").optional().isBoolean(),
    body("is_active").optional().isBoolean(),
    body("sort_order").optional().isInt({ min: 0, max: 100000 }),
  ]),
  controller.updateMenu
);

router.delete(
  "/:id",
  ...staff,
  scopes,
  validate([param("id").isInt({ min: 1 })]),
  controller.deleteMenu
);

/* -------------------------------------------------------------------------- */
/* The dishes of a menu                                                        */
/* -------------------------------------------------------------------------- */

router.get("/:id/items", ...staff, scopes, validate([param("id").isInt({ min: 1 })]), controller.listMenuItems);

router.post(
  "/:id/items",
  ...staff,
  scopes,
  validate([
    param("id").isInt({ min: 1 }),
    body("menu_item_id").isInt({ min: 1 }),
    body("price_override").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("sort_order").optional().isInt({ min: 0, max: 100000 }),
    body("is_active").optional().isBoolean(),
    body("is_available").optional().isBoolean(),
  ]),
  controller.addMenuItem
);

router.patch(
  "/:id/items/:mappingId",
  ...staff,
  scopes,
  validate([
    param("id").isInt({ min: 1 }),
    param("mappingId").isInt({ min: 1 }),
    body("price_override").optional().isFloat({ min: 0 }),
    body("sort_order").optional().isInt({ min: 0, max: 100000 }),
    body("is_active").optional().isBoolean(),
    body("is_available").optional().isBoolean(),
  ]),
  controller.updateMenuItem
);

router.delete(
  "/:id/items/:menuItemId",
  ...staff,
  scopes,
  validate([param("id").isInt({ min: 1 }), param("menuItemId").isInt({ min: 1 })]),
  controller.removeMenuItem
);

module.exports = router;
