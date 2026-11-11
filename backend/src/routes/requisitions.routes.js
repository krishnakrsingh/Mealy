/**
 * Requisitions (stock + purchase) — mounted at /api/v1/requisitions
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
const controller = require("../controllers/requisition.controller");

const router = Router();

const READ_PERMISSIONS = [PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.INVENTORY_ITEMS_MANAGE];
const WRITE_PERMISSIONS = [PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.INVENTORY_ITEMS_MANAGE, PERMISSIONS.ORDERS_VIEW];

const idParam = param("id").isInt({ min: 1 }).withMessage("must be a positive integer");

/* -------------------------------------------------------------------------- */
/* Stock requisitions (branch -> central kitchen / vendor)                     */
/* -------------------------------------------------------------------------- */

router.get(
  "/stock",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([
    query("status").optional({ values: "falsy" }).isIn(["draft", "pending", "approved", "rejected", "in_production", "ordered", "fulfilled", "cancelled", "all"]),
    query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.listStock
);

router.get(
  "/stock/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([idParam]),
  controller.getStock
);

router.post(
  "/stock",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    body("items").exists({ checkFalsy: true }).isArray({ min: 1 }).withMessage("items must be a non-empty array"),
    body("items.*.inventory_item_id").isInt({ min: 1 }),
    body("items.*.quantity").isFloat({ min: 0.0001 }),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("location_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    optionalString("notes", { max: 500 }),
  ]),
  controller.createStock
);

router.post(
  "/stock/:id/transition",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    idParam,
    body("status").isIn(["pending", "approved", "rejected", "in_production", "ordered", "fulfilled", "cancelled"]).withMessage("unsupported status"),
    body("approvals").optional({ values: "falsy" }).isObject(),
    body("central_location_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("supplier_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.transitionStock
);

router.post(
  "/stock/:id/fulfil",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    idParam,
    body("central_kitchen_batch_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("purchase_order_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.fulfilStock
);

/* -------------------------------------------------------------------------- */
/* Purchase requisitions                                                       */
/* -------------------------------------------------------------------------- */

router.get(
  "/purchase",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([
    query("status").optional({ values: "falsy" }).isIn(["draft", "submitted", "approved", "rejected", "converted", "cancelled", "all"]),
    query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.listPurchase
);

router.get(
  "/purchase/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([idParam]),
  controller.getPurchase
);

router.post(
  "/purchase",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    body("items").exists({ checkFalsy: true }).isArray({ min: 1 }).withMessage("items must be a non-empty array"),
    body("items.*.inventory_item_id").isInt({ min: 1 }),
    body("items.*.quantity").isFloat({ min: 0.0001 }),
    body("items.*.estimated_price").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("location_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    optionalString("notes", { max: 500 }),
    optionalString("attachment", { max: 500 }),
  ]),
  controller.createPurchase
);

router.post(
  "/purchase/:id/transition",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    idParam,
    body("status").isIn(["submitted", "approved", "rejected", "converted", "cancelled"]).withMessage("unsupported status"),
    body("approvals").optional({ values: "falsy" }).isObject(),
    body("purchase_order_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.transitionPurchase
);

module.exports = router;
