const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body, param, query, requiredString, optionalString } = require("../utils/validation");
const controller = require("../controllers/outlet.controller");

const router = Router();

/** Reads are open to any staff member that can work the till. */
const READ_PERMISSIONS = [PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.POS_ACCESS, PERMISSIONS.ORDERS_VIEW];

router.get(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([query("includeInactive").optional({ values: "falsy" }).isBoolean()]),
  controller.listOutlets
);

router.get(
  "/default",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  controller.getDefaultOutlet
);

router.get(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.getOutlet
);

router.post(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_OUTLETS]),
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
  authorize([PERMISSIONS.SETTINGS_OUTLETS]),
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
  authorize([PERMISSIONS.SETTINGS_OUTLETS]),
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
  authorize([PERMISSIONS.SETTINGS_OUTLETS]),
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.setDefaultOutlet
);

router.patch(
  "/:id/status",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_OUTLETS]),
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
  authorize([PERMISSIONS.SETTINGS_OUTLETS]),
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.deleteOutlet
);

/* -------------------------------------------------------------------------- */
/* FEA-08: franchise / HQ publish, margins, royalties                         */
/* -------------------------------------------------------------------------- */

const franchiseTenantId = (req) => req.user.tenant_id;

const franchiseFail = (next) => (error) => {
  if (error && error.status) return next(error);
  console.error(error);
  return null;
};

router.post(
  "/franchise/publish",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_OUTLETS]),
  controller.scopeOutletWrite,
  validate([
    body("payloadType").optional({ values: "falsy" }).isIn(["recipe", "price"]),
    body("outletIds").isArray({ min: 1, max: 500 }),
    body("itemIds").optional({ values: "falsy" }).isArray({ max: 500 }),
  ]),
  async (req, res, next) => {
    try {
      const franchise = require("../services/franchise.service");
      const type = String((req.body.payloadType || req.body.payload_type || "recipe")).toLowerCase();
      const fn = type === "price" ? franchise.publishPriceListDB : franchise.publishRecipeToOutletsDB;
      const row = await fn(franchiseTenantId(req), {
        outletIds: req.body.outletIds || req.body.outlet_ids,
        itemIds: req.body.itemIds || req.body.item_ids,
        payload: req.body.payload || null,
        publishedBy: req.user.username || null,
      });
      return res.status(201).json({ success: true, data: row });
    } catch (error) {
      const r = franchiseFail(next)(error);
      if (r) return r;
      return res.status(500).json({ success: false, code: "INTERNAL_ERROR", message: "Something went wrong" });
    }
  }
);

router.get(
  "/franchise/publish",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([query("payload_type").optional({ values: "falsy" }).isIn(["recipe", "price"])]),
  async (req, res, next) => {
    try {
      const franchise = require("../services/franchise.service");
      const data = await franchise.listFranchisePublishHistoryDB(franchiseTenantId(req), {
        payload_type: req.query.payload_type,
      });
      return res.status(200).json({ success: true, data });
    } catch (error) {
      const r = franchiseFail(next)(error);
      if (r) return r;
      return res.status(500).json({ success: false, code: "INTERNAL_ERROR", message: "Something went wrong" });
    }
  }
);

router.get(
  "/franchise/margins",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  async (req, res, next) => {
    try {
      const franchise = require("../services/franchise.service");
      const data = await franchise.getOutletMarginCompareDB(franchiseTenantId(req), {
        from: req.query.from,
        to: req.query.to,
      });
      return res.status(200).json({ success: true, data });
    } catch (error) {
      const r = franchiseFail(next)(error);
      if (r) return r;
      return res.status(500).json({ success: false, code: "INTERNAL_ERROR", message: "Something went wrong" });
    }
  }
);

router.post(
  "/franchise/agreements",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_OUTLETS]),
  controller.scopeOutletWrite,
  validate([
    body("outletId").isInt({ min: 1 }),
    body("royaltyRate").optional({ values: "falsy" }).isFloat({ min: 0, max: 100 }),
  ]),
  async (req, res, next) => {
    try {
      const franchise = require("../services/franchise.service");
      const data = await franchise.createFranchiseAgreementDB(franchiseTenantId(req), req.body || {});
      return res.status(201).json({ success: true, data });
    } catch (error) {
      const r = franchiseFail(next)(error);
      if (r) return r;
      return res.status(500).json({ success: false, code: "INTERNAL_ERROR", message: "Something went wrong" });
    }
  }
);

router.post(
  "/franchise/royalty/compute",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_OUTLETS]),
  controller.scopeOutletWrite,
  validate([
    body("outletId").isInt({ min: 1 }),
    body("periodStart").isISO8601(),
    body("periodEnd").isISO8601(),
  ]),
  async (req, res, next) => {
    try {
      const franchise = require("../services/franchise.service");
      const data = await franchise.computeRoyaltyInvoiceDB(franchiseTenantId(req), req.body || {});
      return res.status(200).json({ success: true, data });
    } catch (error) {
      const r = franchiseFail(next)(error);
      if (r) return r;
      return res.status(500).json({ success: false, code: "INTERNAL_ERROR", message: "Something went wrong" });
    }
  }
);

module.exports = router;
