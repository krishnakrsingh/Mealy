/**
 * Bar: counts, kegs, liquor register — mounted at /api/v1/bar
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
const controller = require("../controllers/bar.controller");

const router = Router();

const READ_PERMISSIONS = [PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.INVENTORY_ITEMS_MANAGE];
const WRITE_PERMISSIONS = [PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.INVENTORY_ITEMS_MANAGE];

const idParam = param("id").isInt({ min: 1 }).withMessage("must be a positive integer");

/* -------------------------------------------------------------------------- */
/* Counts (night audit)                                                        */
/* -------------------------------------------------------------------------- */

router.get(
  "/counts",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([
    query("status").optional({ values: "falsy" }).isIn(["draft", "counted", "pending_approval", "approved", "posted", "cancelled", "all"]),
    query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
  ]),
  controller.listCounts
);

router.get(
  "/counts/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([idParam]),
  controller.getCount
);

router.post(
  "/counts",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    body("item_ids").exists({ checkFalsy: true }).isArray({ min: 1 }).withMessage("item_ids must be a non-empty array"),
    body("item_ids.*").isInt({ min: 1 }),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("location_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("business_date").optional({ values: "falsy" }).isISO8601(),
  ]),
  controller.createCount
);

router.post(
  "/counts/:id/submit",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    idParam,
    body("lines").exists({ checkFalsy: true }).isArray({ min: 1 }).withMessage("lines must be a non-empty array"),
    body("lines.*.inventory_item_id").isInt({ min: 1 }),
    body("lines.*.counted_quantity").isFloat({ min: 0 }),
  ]),
  controller.submitCount
);

router.post(
  "/counts/:id/approve",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    idParam,
    body("tolerance_percent").optional({ values: "falsy" }).isFloat({ min: 0, max: 100 }),
  ]),
  controller.approveCount
);

router.post(
  "/night-audit",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("location_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("item_ids").optional({ values: "falsy" }).isArray(),
    body("next_business_date").optional({ values: "falsy" }).isISO8601(),
  ]),
  controller.nightAudit
);

/* -------------------------------------------------------------------------- */
/* Kegs                                                                        */
/* -------------------------------------------------------------------------- */

router.get(
  "/kegs/board",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 })]),
  controller.kegBoard
);

router.get(
  "/kegs/changes",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([
    query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("inventory_item_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.listKegChanges
);

router.post(
  "/kegs/changes",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    body("inventory_item_id").isInt({ min: 1 }).withMessage("must be a positive integer"),
    body("change_type").isIn(["tap_in", "tap_out", "return"]).withMessage("unsupported change_type"),
    body("full_quantity").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("remaining_quantity").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("register_sold").optional({ values: "falsy" }).isFloat({ min: 0 }),
    optionalString("unit", { max: 20 }),
    optionalString("keg_code", { max: 64 }),
    optionalString("reason", { max: 255 }),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("location_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.recordKegChange
);

/* -------------------------------------------------------------------------- */
/* Liquor register                                                             */
/* -------------------------------------------------------------------------- */

router.get(
  "/liquor-register",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([
    query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("location_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("inventory_item_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("movement_type").optional({ values: "falsy" }).isIn(["receipt", "sale", "wastage", "bar_count", "keg_change", "transfer_in", "transfer_out", "adjustment", "all"]),
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
    query("format").optional({ values: "falsy" }).isIn(["csv", "json"]),
  ]),
  controller.liquorRegister
);

router.post(
  "/liquor-register",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    body("inventory_item_id").isInt({ min: 1 }).withMessage("must be a positive integer"),
    body("movement_type").isIn(["receipt", "sale", "wastage", "bar_count", "keg_change", "transfer_in", "transfer_out", "adjustment"]).withMessage("unsupported movement_type"),
    body("quantity_in").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("quantity_out").optional({ values: "falsy" }).isFloat({ min: 0 }),
    optionalString("note", { max: 500 }),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("location_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.recordLiquorMovement
);

module.exports = router;
