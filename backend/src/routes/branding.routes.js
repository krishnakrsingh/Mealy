/**
 * Branding routes — the colour packs of a tenant / outlet.
 */

const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body, query } = require("../utils/validation");
const controller = require("../controllers/branding.controller");

const router = Router();

const staff = [isLoggedIn, isAuthenticated, isSubscriptionActive];
const scopes = authorize([PERMISSIONS.SETTINGS_VIEW]);

router.get("/packs", ...staff, scopes, controller.listPacks);

router.get("/", ...staff, scopes, controller.getBranding);

router.put(
  "/",
  ...staff,
  scopes,
  validate([
    body("pack_code").optional().isString().trim().isLength({ min: 1, max: 30 }),
    body("custom_primary")
      .optional({ values: "falsy" })
      .isString()
      .matches(/^#?[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/)
      .withMessage("must be a hex colour"),
    body("logo_url").optional({ values: "falsy" }).isString().isLength({ max: 2000 }),
    body("receipt_theme").optional({ values: "falsy" }).isString().isLength({ max: 30 }),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 0 }),
  ]),
  controller.updateBranding
);

router.delete(
  "/",
  ...staff,
  scopes,
  validate([query("outlet_id").optional({ values: "falsy" }).isInt({ min: 0 })]),
  controller.deleteBranding
);

module.exports = router;
