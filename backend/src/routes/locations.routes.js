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
const { SCOPES } = require("../config/user.config");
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
  authorize(READ_SCOPES),
  controller.listAllStock
);

router.post(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_SCOPES),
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
  authorize(READ_SCOPES),
  validate([idParam]),
  controller.getLocation
);

router.get(
  "/:id/stock",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_SCOPES),
  validate([idParam, query("search").optional({ values: "falsy" }).isString().isLength({ max: 100 })]),
  controller.getLocationStock
);

router.put(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_SCOPES),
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
  authorize(WRITE_SCOPES),
  validate([idParam]),
  controller.deleteLocation
);

module.exports = router;
