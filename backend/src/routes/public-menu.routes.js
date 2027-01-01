/**
 * Public marketing menu API (6.16) — read-only, embeddable, no auth.
 *
 * Mounted at `/api/v1/public-menu`.
 *
 *   GET /:tenantRef        → the grouped menu as JSON (Cache-Control: public)
 *   GET /:tenantRef/embed  → a minimal HTML page for an <iframe>
 *
 * `?lang=` selects the content language. Every other method is refused: the
 * endpoint is strictly read-only. The per-tenant visibility flag lives in
 * `public_menu_settings` and is managed by staff through PUT /settings.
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
const { validate, body, param, query } = require("../utils/validation");
const controller = require("../controllers/public_menu.controller");
const publicMenuService = require("../services/public_menu.service");
const audit = require("../services/audit.service");
const { AppError } = require("../utils/errors");

const router = Router();

/** Public limiter — the marketing sites of many tenants hit one endpoint. */
const publicLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: "PUBLIC_MENU_RATE_LIMITED",
    message: "Too many requests, please slow down",
  },
});

const tenantRefParam = param("tenantRef")
  .isString()
  .isLength({ min: 1, max: 255 })
  .withMessage("the tenant reference is the store unique_id or the store QR code");

/* -------------------------------------------------------------------------- */
/* Staff: the visibility flag (declared before /:tenantRef so /settings wins)  */
/* -------------------------------------------------------------------------- */

const staff = [isLoggedIn, isAuthenticated, isSubscriptionActive];

router.get("/settings", ...staff, authorize([PERMISSIONS.SETTINGS_VIEW]), async (req, res, next) => {
  try {
    const settings = await publicMenuService.getPublicMenuSettings(req.user.tenant_id);
    return res.status(200).json({ success: true, settings });
  } catch (error) {
    return next(error.status ? error : AppError.internal("INTERNAL_ERROR", "Something went wrong"));
  }
});

router.put(
  "/settings",
  ...staff,
  authorize([PERMISSIONS.SETTINGS_STORE, PERMISSIONS.SETTINGS_GENERAL]),
  validate([
    body("is_enabled").optional().isBoolean(),
    body("cache_seconds").optional().isInt({ min: 30, max: 3600 }),
    body("default_lang").optional().isIn(["en", "hi", "ar", "fr"]),
  ]),
  async (req, res, next) => {
    try {
      const settings = await publicMenuService.savePublicMenuSettings(req.user.tenant_id, req.body || {});
      await audit.record(
        {
          action: audit.ACTIONS.UPDATE,
          entity: "public_menu_settings",
          entity_id: req.user.tenant_id,
          summary: `Public marketing menu ${settings.is_enabled ? "enabled" : "disabled"}`,
        },
        audit.contextFromRequest(req)
      );
      return res.status(200).json({ success: true, settings });
    } catch (error) {
      return next(error.status ? error : AppError.internal("INTERNAL_ERROR", "Something went wrong"));
    }
  }
);

router.get(
  "/:tenantRef",
  publicLimiter,
  validate([
    tenantRefParam,
    query("lang").optional().isIn(["en", "hi", "ar", "fr"]),
  ]),
  controller.menu
);

router.get(
  "/:tenantRef/embed",
  publicLimiter,
  validate([
    tenantRefParam,
    query("lang").optional().isIn(["en", "hi", "ar", "fr"]),
  ]),
  controller.embed
);

module.exports = router;
