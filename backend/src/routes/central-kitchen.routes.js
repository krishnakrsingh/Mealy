/**
 * Central kitchen / franchise distribution — mounted at /api/v1/central-kitchen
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
const controller = require("../controllers/central_kitchen.controller");

const router = Router();

const READ_PERMISSIONS = [PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.INVENTORY_ITEMS_MANAGE];
const WRITE_PERMISSIONS = [PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.INVENTORY_ITEMS_MANAGE];

const idParam = param("id").isInt({ min: 1 }).withMessage("must be a positive integer");

/* batches */

router.get(
  "/batches",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([
    query("status").optional({ values: "falsy" }).isIn(["draft", "in_production", "ready", "dispatched", "completed", "cancelled", "all"]),
  ]),
  controller.listBatches
);

router.get(
  "/batches/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([idParam]),
  controller.getBatch
);

router.post(
  "/batches",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    body("items").exists({ checkFalsy: true }).isArray({ min: 1 }).withMessage("items must be a non-empty array"),
    body("items.*.inventory_item_id").isInt({ min: 1 }),
    body("items.*.quantity").isFloat({ min: 0.0001 }),
    body("items.*.barcode").optional({ values: "falsy" }).isString().isLength({ max: 96 }),
    body("source_location_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    optionalString("notes", { max: 500 }),
  ]),
  controller.createBatch
);

router.post(
  "/batches/:id/transition",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    idParam,
    body("status").isIn(["in_production", "ready", "dispatched", "completed", "cancelled"]).withMessage("unsupported status"),
    body("item_barcodes").optional({ values: "falsy" }).isObject(),
  ]),
  controller.transitionBatch
);

router.post(
  "/batches/:id/dispatch",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    idParam,
    body("destinations").exists({ checkFalsy: true }).isArray({ min: 1 }).withMessage("destinations must be a non-empty array"),
    body("destinations.*.outlet_id").isInt({ min: 1 }).withMessage("must be a positive integer"),
    body("destinations.*.destination_location_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("destinations.*.items").optional({ values: "falsy" }).isArray(),
    body("destinations.*.items.*.inventory_item_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("destinations.*.items.*.quantity").optional({ values: "falsy" }).isFloat({ min: 0.0001 }),
  ]),
  controller.dispatchBatch
);

/* dispatches (branch receive) */

router.get(
  "/dispatches",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([
    query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("status").optional({ values: "falsy" }).isIn(["pending", "dispatched", "received", "cancelled", "all"]),
  ]),
  controller.listDispatches
);

router.get(
  "/dispatches/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([idParam]),
  controller.getDispatch
);

router.post(
  "/dispatches/:id/receive",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    idParam,
    body("scans").exists({ checkFalsy: true }).isArray({ min: 1 }).withMessage("scans must be a non-empty array"),
    body("scans.*.barcode").optional({ values: "falsy" }).isString().isLength({ max: 96 }),
    body("scans.*.inventory_item_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("scans.*.quantity").isFloat({ min: 0.0001 }).withMessage("must be greater than zero"),
    body("destination_location_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("unit_cost").optional({ values: "falsy" }).isFloat({ min: 0 }),
  ]),
  controller.receiveDispatch
);

module.exports = router;
