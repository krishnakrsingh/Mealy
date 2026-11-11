/**
 * Floors.
 *
 * Mounted at `/api/v1/floors`.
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
  idParam,
  requiredString,
  optionalString,
  bool,
} = require("../utils/validation");
const controller = require("../controllers/floor.controller");

const router = Router();

const staff = [isLoggedIn, isAuthenticated, isSubscriptionActive];
const manage = authorize([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.ORDERS_VIEW, PERMISSIONS.POS_ACCESS]);
const view = authorize([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.ORDERS_VIEW, PERMISSIONS.POS_ACCESS, PERMISSIONS.RESERVATIONS_VIEW]);

router.get("/", ...staff, view, controller.listFloors);

router.post(
  "/",
  ...staff,
  manage,
  validate([
    requiredString("name", { max: 120 }),
    body("outlet_id").optional().isInt({ min: 1 }),
    body("sort_order").optional().isInt({ min: 0, max: 100000 }),
    bool("is_active"),
  ]),
  controller.createFloor
);

router.put(
  "/order",
  ...staff,
  manage,
  validate([body("floor_ids").isArray({ min: 1, max: 200 })]),
  controller.reorderFloors
);

router.get("/:id", ...staff, view, validate([idParam("id")]), controller.getFloor);

router.put(
  "/:id",
  ...staff,
  manage,
  validate([
    idParam("id"),
    optionalString("name", { max: 120 }),
    body("outlet_id").optional().isInt({ min: 1 }),
    body("sort_order").optional().isInt({ min: 0, max: 100000 }),
    bool("is_active"),
  ]),
  controller.updateFloor
);

router.delete("/:id", ...staff, manage, validate([idParam("id")]), controller.deleteFloor);

module.exports = router;
