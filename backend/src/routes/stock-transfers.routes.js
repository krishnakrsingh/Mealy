/**
 * Stock transfers between locations — mounted at /api/v1/stock-transfers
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
const controller = require("../controllers/stock_transfer.controller");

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
    query("status").optional({ values: "falsy" }).isString().isLength({ max: 40 }),
    query("locationId").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.listTransfers
);

router.post(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    body("from_location_id").isInt({ min: 1 }).withMessage("must be a positive integer"),
    body("to_location_id").isInt({ min: 1 }).withMessage("must be a positive integer"),
    optionalString("notes", { max: 500 }),
    body("items").isArray({ min: 1 }).withMessage("at least one item is required"),
  ]),
  controller.createTransfer
);

router.get(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([idParam]),
  controller.getTransfer
);

router.put(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    idParam,
    optionalString("notes", { max: 500 }),
    body("items").optional({ values: "falsy" }).isArray(),
  ]),
  controller.updateTransfer
);

router.delete(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([idParam]),
  controller.deleteTransfer
);

router.post(
  "/:id/dispatch",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([idParam]),
  controller.dispatchTransfer
);

router.post(
  "/:id/complete",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([idParam]),
  controller.completeTransfer
);

router.post(
  "/:id/cancel",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([idParam]),
  controller.cancelTransfer
);

module.exports = router;
