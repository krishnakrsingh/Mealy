/**
 * Serial numbers — mounted at /api/v1/serials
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
  requiredString,
  optionalString,
} = require("../utils/validation");
const controller = require("../controllers/serial.controller");

const router = Router();

const READ_SCOPES = [SCOPES.INVENTORY, SCOPES.VIEW_INVENTORY, SCOPES.MANAGE_INVENTORY];
const WRITE_SCOPES = [SCOPES.INVENTORY, SCOPES.MANAGE_INVENTORY, SCOPES.ORDERS];

const idParam = param("id").isInt({ min: 1 }).withMessage("must be a positive integer");
const serialLine = () =>
  body("serials").exists({ checkFalsy: true }).isArray({ min: 1 }).withMessage("serials must be a non-empty array");
const itemId = () =>
  body("inventory_item_id").isInt({ min: 1 }).withMessage("must be a positive integer");

router.get(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_SCOPES),
  validate([
    query("inventory_item_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("status").optional({ values: "falsy" }).isIn(["available", "reserved", "sold", "returned", "defective", "scrapped", "lost", "all"]),
    query("serial").optional({ values: "falsy" }).isString().isLength({ max: 96 }),
    query("warranty_expiring_in_days").optional({ values: "falsy" }).isInt({ min: 1, max: 3650 }),
    query("page").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("perPage").optional({ values: "falsy" }).isInt({ min: 1, max: 200 }),
  ]),
  controller.listSerials
);

router.get(
  "/:id/history",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_SCOPES),
  validate([idParam]),
  controller.getSerialHistory
);

router.post(
  "/record",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_SCOPES),
  validate([
    itemId(),
    body("serials").optional({ values: "falsy" }).isArray({ max: 5000 }),
    body("quantity").optional({ values: "falsy" }).isInt({ min: 1, max: 5000 }),
    body("purchase_receipt_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("location_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("warranty_until").optional({ values: "falsy" }).isISO8601(),
  ]),
  controller.recordAtReceipt
);

router.post(
  "/reserve",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_SCOPES),
  validate([itemId(), serialLine(), body("order_id").optional({ values: "falsy" }).isInt({ min: 1 })]),
  controller.reserve
);

router.post(
  "/consume",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_SCOPES),
  validate([
    itemId(),
    serialLine(),
    body("sale_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("order_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.consume
);

router.post(
  "/release",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_SCOPES),
  validate([
    itemId(),
    serialLine(),
    body("target").optional({ values: "falsy" }).isIn(["available", "returned"]),
    body("order_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("sale_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.release
);

router.post(
  "/status",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_SCOPES),
  validate([
    itemId(),
    requiredString("serial", { max: 96 }),
    body("status").isIn(["defective", "scrapped", "lost", "available"]).withMessage("unsupported status"),
    optionalString("reason", { max: 255 }),
  ]),
  controller.markStatus
);

module.exports = router;
