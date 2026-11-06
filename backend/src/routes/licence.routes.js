/**
 * Platform licence routes — signed offline licences (backlog 16.11).
 */

const { Router } = require("express");

const { isLoggedIn, isAuthenticated, isSuperAdmin, isSubscriptionActive } = require("../middlewares/auth.middleware");
const { validate, body } = require("../utils/validation");
const controller = require("../controllers/licence.controller");

const router = Router();

/* -------------------------------------------------------------------------- */
/* Platform administration                                                     */
/* -------------------------------------------------------------------------- */

router.post(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSuperAdmin,
  validate([
    body("tenant_id").isInt({ min: 1 }).withMessage("must be a tenant id"),
    body("plan").optional({ values: "falsy" }).isString().trim().isLength({ max: 64 }),
    body("expiry").isISO8601().withMessage("must be an ISO date"),
    body("allowed_outlets").optional({ values: "falsy" }).isInt({ min: 0 }),
    body("features").optional({ values: "falsy" }).isArray(),
  ]),
  controller.issue
);

/* -------------------------------------------------------------------------- */
/* Tenant side                                                                 */
/* -------------------------------------------------------------------------- */

router.get(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  controller.getOwn
);

router.post(
  "/verify",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  validate([
    body("licence").isString().trim().isLength({ min: 8, max: 20000 }).withMessage("must be a licence token"),
    body("now").optional({ values: "falsy" }).isISO8601(),
  ]),
  controller.verify
);

router.get(
  "/offline-branding",
  isLoggedIn,
  isAuthenticated,
  controller.getOfflineBranding
);

router.put(
  "/offline-branding",
  isLoggedIn,
  isAuthenticated,
  validate([
    body("product_name").optional({ values: "falsy" }).isString().trim().isLength({ min: 1, max: 120 }),
    body("support_contact").optional({ values: "falsy" }).isString().trim().isLength({ min: 3, max: 255 }),
    body("primary_colour")
      .optional({ values: "falsy" })
      .isString()
      .matches(/^#?[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/)
      .withMessage("must be a hex colour"),
  ]),
  controller.updateOfflineBranding
);

module.exports = router;
