/**
 * Suppliers — mounted at /api/v1/suppliers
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
const controller = require("../controllers/vendor.controller");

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
    query("page").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("perPage").optional({ values: "falsy" }).isInt({ min: 1, max: 100 }),
    query("sort").optional({ values: "falsy" }).isString().isLength({ max: 40 }),
    query("search").optional({ values: "falsy" }).isString().isLength({ max: 100 }),
  ]),
  controller.listSuppliers
);

router.get(
  "/all",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  controller.listAllSuppliers
);

router.get(
  "/search",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([query("q").optional({ values: "falsy" }).isString().isLength({ max: 100 })]),
  controller.searchSuppliers
);

router.get(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([idParam]),
  controller.getSupplier
);

router.post(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    requiredString("name", { min: 2, max: 200 }),
    optionalString("contact_person", { max: 150 }),
    optionalString("phone", { max: 20 }),
    body("email").optional({ values: "falsy" }).isEmail().withMessage("must be a valid email"),
    optionalString("address", { max: 500 }),
    optionalString("gstin", { max: 20 }),
    optionalString("payment_terms", { max: 120 }),
    body("credit_limit").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("is_active").optional({ values: "falsy" }).isBoolean(),
    optionalString("notes", { max: 500 }),
  ]),
  controller.createSupplier
);

router.put(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    idParam,
    body("name").optional({ values: "falsy" }).isString().trim().isLength({ min: 2, max: 200 }),
    optionalString("contact_person", { max: 150 }),
    optionalString("phone", { max: 20 }),
    body("email").optional({ values: "falsy" }).isEmail().withMessage("must be a valid email"),
    optionalString("address", { max: 500 }),
    optionalString("gstin", { max: 20 }),
    optionalString("payment_terms", { max: 120 }),
    body("credit_limit").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("is_active").optional({ values: "falsy" }).isBoolean(),
    optionalString("notes", { max: 500 }),
  ]),
  controller.updateSupplier
);

router.delete(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([idParam]),
  controller.deleteSupplier
);

router.post(
  "/:id/restore",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([idParam]),
  controller.restoreSupplier
);

/* -------------------------------------------------------------------------- */
/* Supplier price list                                                          */
/* -------------------------------------------------------------------------- */

router.get(
  "/:id/items",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([idParam]),
  controller.listSupplierItems
);

router.post(
  "/:id/items",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    idParam,
    body("inventory_item_id").isInt({ min: 1 }).withMessage("must be a positive integer"),
    body("unit_price").isFloat({ min: 0 }).withMessage("must be a positive number"),
    body("pack_size").optional({ values: "falsy" }).isFloat({ min: 0 }),
    optionalString("pack_unit", { max: 20 }),
    body("lead_time_days").optional({ values: "falsy" }).isInt({ min: 0, max: 365 }),
    body("is_preferred").optional({ values: "falsy" }).isBoolean(),
  ]),
  controller.addSupplierItem
);

router.put(
  "/:id/items/:itemId",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    idParam,
    param("itemId").isInt({ min: 1 }).withMessage("must be a positive integer"),
    body("unit_price").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("pack_size").optional({ values: "falsy" }).isFloat({ min: 0 }),
    optionalString("pack_unit", { max: 20 }),
    body("lead_time_days").optional({ values: "falsy" }).isInt({ min: 0, max: 365 }),
    body("is_preferred").optional({ values: "falsy" }).isBoolean(),
  ]),
  controller.updateSupplierItem
);

router.delete(
  "/:id/items/:itemId",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    idParam,
    param("itemId").isInt({ min: 1 }).withMessage("must be a positive integer"),
  ]),
  controller.deleteSupplierItem
);

/* -------------------------------------------------------------------------- */
/* Performance & balance                                                       */
/* -------------------------------------------------------------------------- */

router.get(
  "/:id/performance",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([idParam]),
  controller.getSupplierPerformance
);

router.get(
  "/:id/balance",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([idParam]),
  controller.getSupplierBalance
);

router.post(
  "/:id/balance/reconcile",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([idParam]),
  controller.reconcileSupplierBalance
);

module.exports = router;
