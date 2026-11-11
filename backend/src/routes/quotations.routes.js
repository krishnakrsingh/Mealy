/**
 * Supplier quotations — mounted at /api/v1/quotations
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
  optionalString,
} = require("../utils/validation");
const controller = require("../controllers/quotation.controller");

const router = Router();

const READ_PERMISSIONS = [PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.INVENTORY_ITEMS_MANAGE];
const WRITE_PERMISSIONS = [PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.INVENTORY_ITEMS_MANAGE];

const idParam = param("id").isInt({ min: 1 }).withMessage("must be a positive integer");

router.get(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([
    query("status").optional({ values: "falsy" }).isIn(["draft", "submitted", "received", "awarded", "rejected", "expired", "all"]),
    query("supplier_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.listQuotations
);

router.get(
  "/compare",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([
    query("supplier_quotation_ids").optional({ values: "falsy" }).isString().isLength({ max: 500 }),
  ]),
  /* the compare route needs the ids as an array — accept a comma list */
  (req, res, next) => {
    if (req.query.supplier_quotation_ids) {
      req.body = {
        ...req.body,
        supplier_quotation_ids: String(req.query.supplier_quotation_ids)
          .split(",")
          .map((value) => Number(value.trim()))
          .filter((value) => Number.isInteger(value) && value > 0),
      };
    }
    return next();
  },
  controller.compare
);

router.get(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([idParam]),
  controller.getQuotation
);

router.post(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    body("supplier_id").isInt({ min: 1 }).withMessage("must be a positive integer"),
    body("items").exists({ checkFalsy: true }).isArray({ min: 1 }).withMessage("items must be a non-empty array"),
    body("items.*.inventory_item_id").isInt({ min: 1 }),
    body("items.*.quantity").isFloat({ min: 0.0001 }),
    body("items.*.unit_price").isFloat({ min: 0 }),
    body("valid_until").optional({ values: "falsy" }).isISO8601(),
    body("lead_time_days").optional({ values: "falsy" }).isInt({ min: 0, max: 365 }),
    optionalString("payment_terms", { max: 120 }),
    optionalString("notes", { max: 500 }),
  ]),
  controller.createQuotation
);

router.post(
  "/compare",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([
    body("supplier_quotation_ids").optional({ values: "falsy" }).isArray(),
    body("reference_items").optional({ values: "falsy" }).isArray(),
  ]),
  controller.compare
);

router.post(
  "/:id/transition",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    idParam,
    body("status").isIn(["submitted", "received", "awarded", "rejected", "expired"]).withMessage("unsupported status"),
    body("valid_until").optional({ values: "falsy" }).isISO8601(),
    body("lead_time_days").optional({ values: "falsy" }).isInt({ min: 0, max: 365 }),
    optionalString("payment_terms", { max: 120 }),
  ]),
  controller.transitionQuotation
);

module.exports = router;
