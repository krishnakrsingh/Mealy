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
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body, param, query, idParam, optionalString, bool } = require("../utils/validation");
const { AppError } = require("../utils/errors");
const fileManager = require("../services/file_manager.service");
const controller = require("../controllers/marketplace.controller");

const router = Router();

const staff = [isLoggedIn, isAuthenticated, isSubscriptionActive];
const manage = authorize([PERMISSIONS.ORDERS_VIEW, PERMISSIONS.SETTINGS_VIEW]);
const view = authorize([PERMISSIONS.ORDERS_VIEW, PERMISSIONS.SETTINGS_VIEW]);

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

/* -------------------------------------------------------------------------- */
/* FEA-05: 86 — mark out of stock (fan-out to every channel) + payouts         */
/* -------------------------------------------------------------------------- */

router.post(
  "/integrations/86",
  writeLimiter,
  ...staff,
  manage,
  validate([body("menu_item_id").isInt({ min: 1 })]),
  async (req, res, next) => {
    try {
      const marketplaceService = require("../services/marketplace.service");
      const result = await marketplaceService.markItemOutOfStockDB(req.user.tenant_id, Number(req.body.menu_item_id));
      return res.status(200).json({ success: true, ...result });
    } catch (error) {
      if (error && error.status) return next(error);
      console.error(error);
      return res.status(500).json({ success: false, code: "INTERNAL_ERROR", message: "Something went wrong" });
    }
  }
);

router.post(
  "/payouts",
  writeLimiter,
  ...staff,
  manage,
  validate([
    body("provider").isString({ min: 1 }).trim(),
    body("period_start").isISO8601(),
    body("period_end").isISO8601(),
    body("gross_amount").optional().isFloat({ min: 0 }),
    body("expected_commission").optional().isFloat({ min: 0 }),
    body("expected_fees").optional().isFloat({ min: 0 }),
    body("expected_net").optional().isFloat({ min: 0 }),
    body("actual_received").optional().isFloat({ min: 0 }),
    body("integration_id").optional().isInt({ min: 1 }),
    body("currency").optional().isString().trim().isLength({ min: 1, max: 10 }),
    body("reference").optional().isString().isLength({ max: 120 }),
    body("status").optional().isIn(["expected", "received", "disputed"]),
  ]),
  async (req, res, next) => {
    try {
      const payoutService = require("../services/aggregator_payout.service");
      const row = await payoutService.recordAggregatorPayoutDB(req.user.tenant_id, req.body || {});
      return res.status(201).json({ success: true, data: row });
    } catch (error) {
      if (error && error.status) return next(error);
      console.error(error);
      return res.status(500).json({ success: false, code: "INTERNAL_ERROR", message: "Something went wrong" });
    }
  }
);

router.get(
  "/payouts/variance",
  ...staff,
  view,
  async (req, res, next) => {
    try {
      const payoutService = require("../services/aggregator_payout.service");
      const report = await payoutService.getPayoutVarianceReportDB(req.user.tenant_id, {
        provider: req.query.provider,
        from: req.query.from,
        to: req.query.to,
      });
      return res.status(200).json({ success: true, data: report });
    } catch (error) {
      if (error && error.status) return next(error);
      console.error(error);
      return res.status(500).json({ success: false, code: "INTERNAL_ERROR", message: "Something went wrong" });
    }
  }
);

router.get(
  "/payouts",
  ...staff,
  view,
  async (req, res, next) => {
    try {
      const payoutService = require("../services/aggregator_payout.service");
      const rows = await payoutService.listAggregatorPayoutsDB(req.user.tenant_id, {
        provider: req.query.provider,
        from: req.query.from,
        to: req.query.to,
        limit: req.query.limit,
      });
      return res.status(200).json({ success: true, data: rows });
    } catch (error) {
      if (error && error.status) return next(error);
      console.error(error);
      return res.status(500).json({ success: false, code: "INTERNAL_ERROR", message: "Something went wrong" });
    }
  }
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

/**
 * Banner images must be real images. The declared MIME is checked
 * against the magic bytes before the controller stores anything: a
 * client-supplied `image/png` label on PDF/HTML bytes is rejected.
 * The file manager enforces the same check for general uploads;
 * this guard additionally restricts banners to image types.
 */
async function requireBannerImageMime(req, res, next) {
  try {
    const upload = req.files && req.files.file
      ? Array.isArray(req.files.file) ? req.files.file[0] : req.files.file
      : null;
    if (!upload) {
      throw AppError.badRequest("FILE_REQUIRED", "A banner image file is required (field 'file')");
    }
    let buffer = upload.data && upload.data.length ? upload.data : null;
    if (!buffer && upload.tempFilePath) {
      buffer = await require("fs/promises").readFile(upload.tempFilePath);
    }
    if (!buffer) throw AppError.badRequest("FILE_REQUIRED", "The uploaded file could not be read");
    const sniffed = fileManager.sniffMime(buffer);
    if (!sniffed || !sniffed.startsWith("image/")) {
      throw AppError.badRequest("FILE_NOT_AN_IMAGE", "Only image files can be a banner");
    }
    fileManager.assertMimeMatchesSniff(buffer, String(upload.mimetype || "image/jpeg"));
    return next();
  } catch (error) {
    if (error && error.status) return next(error);
    console.error(error);
    return next(AppError.internal("INTERNAL_ERROR", "Something went wrong"));
  }
}

router.post(
  "/banners/upload",
  writeLimiter,
  ...staff,
  manage,
  requireBannerImageMime,
  controller.uploadBannerImage
);

module.exports = router;
