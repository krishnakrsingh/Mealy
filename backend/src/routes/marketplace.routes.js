/**
 * Marketplace outbound integrations + delivery banners.
 *
 * Mounted at `/api/v1/marketplace`.
 */

const { Router } = require("express");
const { rateLimit } = require("express-rate-limit");
const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { SCOPES } = require("../config/user.config");
const { validate, body, param, query, idParam, optionalString, bool } = require("../utils/validation");
const controller = require("../controllers/marketplace.controller");

const router = Router();

const staff = [isLoggedIn, isAuthenticated, isSubscriptionActive];
const manage = authorize([SCOPES.ORDERS, SCOPES.SETTINGS]);
const view = authorize([SCOPES.ORDERS, SCOPES.SETTINGS]);

const writeLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, code: "RATE_LIMITED", message: "Too many requests, please slow down" },
});

/* -------------------------------------------------------------------------- */
/* Outbound integrations                                                       */
/* -------------------------------------------------------------------------- */

router.get("/integrations", ...staff, view, query("provider").optional().isIn(["zomato", "swiggy", "uber_eats", "glovo", "deliveroo"]), controller.listIntegrations);

router.post(
  "/integrations/:id/credentials",
  writeLimiter,
  ...staff,
  manage,
  validate([
    idParam("id"),
    body("base_url").isString().isLength({ min: 1, max: 500 }),
    body("api_key").isString().isLength({ min: 1, max: 255 }),
    body("api_secret").optional().isString().isLength({ max: 500 }),
    body("timeout_ms").optional().isInt({ min: 500, max: 30000 }),
  ]),
  controller.saveCredentials
);

router.post(
  "/integrations/:id/test",
  writeLimiter,
  ...staff,
  view,
  validate([idParam("id")]),
  controller.testConnection
);

router.post(
  "/integrations/:id/catalogue",
  writeLimiter,
  ...staff,
  manage,
  validate([
    idParam("id"),
    body("menu_item_ids").optional().isArray({ max: 500 }),
  ]),
  controller.pushCatalogue
);

router.get("/integrations/:id/items", ...staff, view, validate([idParam("id")]), controller.listItemMappings);

router.put(
  "/integrations/:id/items",
  ...staff,
  manage,
  validate([
    idParam("id"),
    body("mappings").isArray({ max: 500 }),
  ]),
  controller.saveItemMappings
);

router.post(
  "/integrations/:id/availability",
  writeLimiter,
  ...staff,
  manage,
  validate([
    idParam("id"),
    body("menu_item_id").isInt({ min: 1 }),
    bool("is_available"),
  ]),
  controller.pushAvailability
);

router.post(
  "/integrations/:id/orders/respond",
  writeLimiter,
  ...staff,
  manage,
  validate([
    idParam("id"),
    body("delivery_order_id").optional().isInt({ min: 1 }),
    body("external_order_id").optional().isString().isLength({ max: 120 }),
    bool("accept"),
    optionalString("reason", { max: 500 }),
  ]),
  controller.respondToOrder
);

router.post(
  "/integrations/:id/orders/status",
  writeLimiter,
  ...staff,
  manage,
  validate([
    idParam("id"),
    body("delivery_order_id").optional().isInt({ min: 1 }),
    body("external_order_id").optional().isString().isLength({ max: 120 }),
    body("status").isIn(["pending", "accepted", "preparing", "rider_assigned", "ready", "on_the_way", "delivered", "cancelled"]),
  ]),
  controller.updateOrderStatus
);

router.get(
  "/events",
  ...staff,
  view,
  validate([
    query("provider").optional().isIn(["zomato", "swiggy", "uber_eats", "glovo", "deliveroo"]),
    query("integration_id").optional().isInt({ min: 1 }),
    query("limit").optional().isInt({ min: 1, max: 200 }),
  ]),
  controller.listEvents
);

router.get(
  "/queue",
  ...staff,
  view,
  validate([
    query("status").optional().isIn(["pending", "done", "failed", "dead", "blocked"]),
    query("limit").optional().isInt({ min: 1, max: 200 }),
  ]),
  controller.listQueue
);

/* -------------------------------------------------------------------------- */
/* Delivery banners (8.10)                                                     */
/* -------------------------------------------------------------------------- */

router.get(
  "/banners",
  ...staff,
  view,
  validate([query("includeInactive").optional().isIn(["true", "false"])]),
  controller.listBanners
);

router.post(
  "/banners",
  writeLimiter,
  ...staff,
  manage,
  validate([
    body("image_url").isString().isLength({ min: 1, max: 2000 }),
    body("title").optional().isString().isLength({ max: 150 }),
    body("link_url").optional().isString().isLength({ max: 2000 }),
    body("position").optional().isIn(["top", "bottom", "hero"]),
    body("sort_order").optional().isInt({ min: 0, max: 100000 }),
    body("starts_at").optional().isISO8601(),
    body("ends_at").optional().isISO8601(),
    bool("is_active"),
  ]),
  controller.createBanner
);

router.put(
  "/banners/:id",
  ...staff,
  manage,
  validate([
    idParam("id"),
    body("image_url").optional().isString().isLength({ min: 1, max: 2000 }),
    body("title").optional().isString().isLength({ max: 150 }),
    body("link_url").optional().isString().isLength({ max: 2000 }),
    body("position").optional().isIn(["top", "bottom", "hero"]),
    body("sort_order").optional().isInt({ min: 0, max: 100000 }),
    body("starts_at").optional().isISO8601(),
    body("ends_at").optional().isISO8601(),
  ]),
  controller.updateBanner
);

router.delete("/banners/:id", ...staff, manage, validate([idParam("id")]), controller.deleteBanner);

router.post(
  "/banners/upload",
  writeLimiter,
  ...staff,
  manage,
  controller.uploadBannerImage
);

module.exports = router;
