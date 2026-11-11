/**
 * Production batches — mounted at /api/v1/production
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
const controller = require("../controllers/production.controller");

const router = Router();

const READ_PERMISSIONS = [PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.INVENTORY_ITEMS_MANAGE];
const WRITE_PERMISSIONS = [PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.INVENTORY_ITEMS_MANAGE];

const idParam = param("id").isInt({ min: 1 }).withMessage("must be a positive integer");

const batchLines = () =>
  body("items")
    .exists({ checkFalsy: true })
    .isArray({ min: 1 })
    .withMessage("items must be a non-empty array");

router.get(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([
    query("status").optional({ values: "falsy" }).isIn(["draft", "in_progress", "completed", "cancelled", "all"]),
    query("type").optional({ values: "falsy" }).isIn(["produce", "move", "all"]),
    query("location_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
    query("page").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("perPage").optional({ values: "falsy" }).isInt({ min: 1, max: 200 }),
  ]),
  controller.listBatches
);

router.get(
  "/yield-variance",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
    query("location_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.yieldVariance
);

router.get(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([idParam]),
  controller.getBatch
);

router.post(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    body("type").optional({ values: "falsy" }).isIn(["produce", "move"]),
    body("location_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    batchLines(),
    body("items.*.inventory_item_id").isInt({ min: 1 }).withMessage("must be a positive integer"),
    body("items.*.quantity").isFloat({ min: 0.0001 }).withMessage("must be greater than zero"),
    body("items.*.role").isIn(["input", "output"]).withMessage('must be "input" or "output"'),
    body("items.*.unit_cost").optional({ values: "falsy" }).isFloat({ min: 0 }),
    optionalString("notes", { max: 500 }),
  ]),
  controller.createBatch
);

router.post(
  "/:id/complete",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    idParam,
    body("produced_quantity").isFloat({ min: 0.0001 }).withMessage("must be greater than zero"),
    body("wastage_reason_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("actual_quantities").optional({ values: "falsy" }).isObject(),
  ]),
  controller.completeBatch
);

module.exports = router;
