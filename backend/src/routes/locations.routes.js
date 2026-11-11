/**
 * Stock locations — mounted at /api/v1/locations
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
const controller = require("../controllers/location.controller");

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
    query("includeInactive").optional({ values: "falsy" }).isBoolean(),
    query("outletId").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.listLocations
);

router.get(
  "/stock",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  controller.listAllStock
);

router.post(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    requiredString("name", { min: 2, max: 150 }),
    optionalString("code", { max: 30 }),
    body("location_type")
      .optional({ values: "falsy" })
      .isIn(["main_store", "kitchen", "bar", "warehouse", "storage", "other"]),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("is_default").optional({ values: "falsy" }).isBoolean(),
    body("is_active").optional({ values: "falsy" }).isBoolean(),
  ]),
  controller.createLocation
);

router.get(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([idParam]),
  controller.getLocation
);

router.get(
  "/:id/stock",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([idParam, query("search").optional({ values: "falsy" }).isString().isLength({ max: 100 })]),
  controller.getLocationStock
);

router.put(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    idParam,
    body("name").optional({ values: "falsy" }).isString().trim().isLength({ min: 2, max: 150 }),
    optionalString("code", { max: 30 }),
    body("location_type")
      .optional({ values: "falsy" })
      .isIn(["main_store", "kitchen", "bar", "warehouse", "storage", "other"]),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("is_default").optional({ values: "falsy" }).isBoolean(),
    body("is_active").optional({ values: "falsy" }).isBoolean(),
  ]),
  controller.updateLocation
);

router.delete(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([idParam]),
  controller.deleteLocation
);

module.exports = router;
