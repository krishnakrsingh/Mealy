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
const { SCOPES } = require("../config/user.config");
const {
  validate,
  body,
  param,
  query,
  optionalString,
} = require("../utils/validation");
const controller = require("../controllers/stock_transfer.controller");

const router = Router();

const READ_SCOPES = [SCOPES.INVENTORY, SCOPES.VIEW_INVENTORY, SCOPES.MANAGE_INVENTORY];
const WRITE_SCOPES = [SCOPES.INVENTORY, SCOPES.MANAGE_INVENTORY];

const idParam = param("id").isInt({ min: 1 }).withMessage("must be a positive integer");

router.get(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_SCOPES),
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
  authorize(WRITE_SCOPES),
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
  authorize(READ_SCOPES),
  validate([idParam]),
  controller.getTransfer
);

router.put(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_SCOPES),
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
  authorize(WRITE_SCOPES),
  validate([idParam]),
  controller.deleteTransfer
);

router.post(
  "/:id/dispatch",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_SCOPES),
  validate([idParam]),
  controller.dispatchTransfer
);

router.post(
  "/:id/complete",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_SCOPES),
  validate([idParam]),
  controller.completeTransfer
);

router.post(
  "/:id/cancel",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_SCOPES),
  validate([idParam]),
  controller.cancelTransfer
);

module.exports = router;
