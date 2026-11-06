const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { SCOPES } = require("../config/user.config");
const { validate, body, param, query, requiredString, optionalString } = require("../utils/validation");
const controller = require("../controllers/outlet.controller");

const router = Router();

/** Reads are open to any staff member that can work the till. */
const READ_SCOPES = [SCOPES.SETTINGS, SCOPES.POS, SCOPES.ORDERS];

router.get(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_SCOPES),
  validate([query("includeInactive").optional({ values: "falsy" }).isBoolean()]),
  controller.listOutlets
);

router.get(
  "/default",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_SCOPES),
  controller.getDefaultOutlet
);

router.get(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_SCOPES),
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.getOutlet
);

router.post(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.SETTINGS]),
  validate([
    requiredString("name", { min: 2, max: 150 }),
    optionalString("code", { max: 20 }),
    optionalString("address", { max: 500 }),
    optionalString("phone", { max: 20 }),
    body("email").optional({ values: "falsy" }).isEmail().withMessage("must be a valid email"),
    optionalString("city", { max: 100 }),
    optionalString("state", { max: 100 }),
    optionalString("country", { max: 100 }),
    optionalString("pincode", { max: 15 }),
    optionalString("gstin", { max: 20 }),
    optionalString("fssai_license", { max: 30 }),
    optionalString("sac_code", { max: 12 }),
    optionalString("currency", { max: 10 }),
    optionalString("timezone", { max: 64 }),
    body("business_day_start_hour")
      .optional({ values: "falsy" })
      .isInt({ min: 0, max: 23 })
      .withMessage("must be an integer between 0 and 23"),
    optionalString("invoice_prefix", { max: 12 }),
    optionalString("token_prefix", { max: 12 }),
  ]),
  controller.createOutlet
);

router.post(
  "/seed-default",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.SETTINGS]),
  validate([
    optionalString("name", { max: 150 }),
    optionalString("code", { max: 20 }),
    optionalString("currency", { max: 10 }),
    optionalString("timezone", { max: 64 }),
  ]),
  controller.seedDefaultOutlet
);

router.put(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.SETTINGS]),
  validate([
    param("id").isInt({ min: 1 }).withMessage("must be a positive integer"),
    body("name").optional({ values: "falsy" }).isString().trim().isLength({ min: 2, max: 150 }),
    body("code").optional({ values: "falsy" }).isString().trim().isLength({ max: 20 }),
    body("address").optional({ values: "falsy" }).isString().trim().isLength({ max: 500 }),
    body("phone").optional({ values: "falsy" }).isString().trim().isLength({ max: 20 }),
    body("email").optional({ values: "falsy" }).isEmail().withMessage("must be a valid email"),
    body("city").optional({ values: "falsy" }).isString().trim().isLength({ max: 100 }),
    body("state").optional({ values: "falsy" }).isString().trim().isLength({ max: 100 }),
    body("country").optional({ values: "falsy" }).isString().trim().isLength({ max: 100 }),
    body("pincode").optional({ values: "falsy" }).isString().trim().isLength({ max: 15 }),
    body("gstin").optional({ values: "falsy" }).isString().trim().isLength({ max: 20 }),
    body("fssai_license").optional({ values: "falsy" }).isString().trim().isLength({ max: 30 }),
    body("sac_code").optional({ values: "falsy" }).isString().trim().isLength({ max: 12 }),
    body("currency").optional({ values: "falsy" }).isString().trim().isLength({ max: 10 }),
    body("timezone").optional({ values: "falsy" }).isString().trim().isLength({ max: 64 }),
    body("business_day_start_hour")
      .optional({ values: "falsy" })
      .isInt({ min: 0, max: 23 })
      .withMessage("must be an integer between 0 and 23"),
    body("invoice_prefix").optional({ values: "falsy" }).isString().trim().isLength({ max: 12 }),
    body("token_prefix").optional({ values: "falsy" }).isString().trim().isLength({ max: 12 }),
  ]),
  controller.updateOutlet
);

router.patch(
  "/:id/default",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.SETTINGS]),
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.setDefaultOutlet
);

router.patch(
  "/:id/status",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.SETTINGS]),
  validate([
    param("id").isInt({ min: 1 }).withMessage("must be a positive integer"),
    body("isActive").isBoolean().withMessage("must be a boolean"),
  ]),
  controller.setOutletStatus
);

router.delete(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.SETTINGS]),
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.deleteOutlet
);

module.exports = router;
