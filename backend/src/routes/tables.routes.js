/**
 * Tables, table groups, waiters and the floor-plan layout.
 *
 * Mounted at `/api/v1/tables`.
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
  bool,
  idParam,
} = require("../utils/validation");
const controller = require("../controllers/table.controller");

const router = Router();

const staff = [isLoggedIn, isAuthenticated, isSubscriptionActive];
const manage = authorize([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.ORDERS_VIEW, PERMISSIONS.POS_ACCESS]);
const view = authorize([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.ORDERS_VIEW, PERMISSIONS.POS_ACCESS, PERMISSIONS.RESERVATIONS_VIEW]);

/* -------------------------------------------------------------------------- */
/* Table groups                                                                 */
/* -------------------------------------------------------------------------- */

router.get("/groups", ...staff, view, controller.listGroups);
router.post(
  "/groups",
  ...staff,
  manage,
  validate([
    body("table_ids").isArray({ min: 2, max: 50 }),
    body("primary_table_id").optional().isInt({ min: 1 }),
    optionalString("name", { max: 150 }),
  ]),
  controller.createGroup
);
router.get("/groups/:id", ...staff, view, validate([idParam("id")]), controller.getGroup);
router.delete("/groups/:id", ...staff, manage, validate([idParam("id")]), controller.dissolveGroup);

router.post(
  "/groups/merge",
  ...staff,
  manage,
  validate([
    body("primary_table_id").isInt({ min: 1 }),
    body("table_ids").isArray({ min: 1, max: 50 }),
    optionalString("reason", { max: 255 }),
  ]),
  controller.mergeTables
);

router.post(
  "/groups/split",
  ...staff,
  manage,
  validate([
    body("table_id").isInt({ min: 1 }),
    body("order_item_ids").optional().isArray({ max: 200 }),
    optionalString("reason", { max: 255 }),
  ]),
  controller.splitTable
);

router.post(
  "/groups/transfer",
  ...staff,
  manage,
  validate([
    body("from_table_id").isInt({ min: 1 }),
    body("to_table_id").isInt({ min: 1 }),
    body("order_ids").optional().isArray({ max: 100 }),
    optionalString("reason", { max: 255 }),
  ]),
  controller.transferOrders
);

/* -------------------------------------------------------------------------- */
/* Floors, waiters and the layout                                               */
/* -------------------------------------------------------------------------- */

router.get("/floors/:floorId/waiters", ...staff, view, validate([idParam("floorId")]), controller.listFloorWaiters);
router.put(
  "/floors/:floorId/waiters",
  ...staff,
  manage,
  validate([
    idParam("floorId"),
    body("waiters").isArray({ max: 100 }),
  ]),
  controller.setFloorWaiters
);

router.get("/floors/:floorId/layout", ...staff, view, validate([idParam("floorId")]), controller.getLayout);
router.put(
  "/floors/:floorId/layout",
  ...staff,
  manage,
  validate([
    idParam("floorId"),
    body("tables").isArray({ max: 500 }),
  ]),
  controller.saveLayout
);

router.post("/recompute-status", ...staff, manage, controller.recomputeStatuses);

/* -------------------------------------------------------------------------- */
/* Tables                                                                       */
/* -------------------------------------------------------------------------- */

router.get("/", ...staff, view, controller.listTables);

router.post(
  "/",
  ...staff,
  manage,
  validate([
    requiredString("table_title", { max: 100 }),
    body("floor_id").optional().isInt({ min: 1 }),
    body("outlet_id").optional().isInt({ min: 1 }),
    body("seating_capacity").optional().isInt({ min: 0, max: 100 }),
    body("shape").optional().isIn(["rect", "circle", "round", "square"]),
    body("pos_x").optional().isFloat(),
    body("pos_y").optional().isFloat(),
    body("width").optional().isFloat(),
    body("height").optional().isFloat(),
    body("rotation").optional().isFloat(),
    optionalString("section", { max: 100 }),
    optionalString("assigned_waiter", { max: 255 }),
    optionalString("notes", { max: 500 }),
  ]),
  controller.createTable
);

router.get("/:id", ...staff, view, validate([idParam("id")]), controller.getTable);

router.put(
  "/:id",
  ...staff,
  manage,
  validate([
    idParam("id"),
    optionalString("table_title", { max: 100 }),
    body("floor_id").optional().isInt({ min: 1 }),
    body("outlet_id").optional().isInt({ min: 1 }),
    body("seating_capacity").optional().isInt({ min: 0, max: 100 }),
    body("shape").optional().isIn(["rect", "circle", "round", "square"]),
    body("pos_x").optional().isFloat(),
    body("pos_y").optional().isFloat(),
    body("width").optional().isFloat(),
    body("height").optional().isFloat(),
    body("rotation").optional().isFloat(),
    optionalString("section", { max: 100 }),
    optionalString("assigned_waiter", { max: 255 }),
    optionalString("notes", { max: 500 }),
    bool("is_active"),
  ]),
  controller.updateTable
);

router.delete("/:id", ...staff, manage, validate([idParam("id")]), controller.deleteTable);

router.patch(
  "/:id/status",
  ...staff,
  manage,
  validate([
    idParam("id"),
    body("status").isIn([
      "available",
      "occupied",
      "reserved",
      "ordering",
      "preparing",
      "ready",
      "billing",
      "cleaning",
      "unavailable",
    ]),
    bool("manual"),
    bool("force"),
    optionalString("reason", { max: 255 }),
  ]),
  controller.setStatus
);

router.delete("/:id/status-override", ...staff, manage, validate([idParam("id")]), controller.clearStatusOverride);

router.post(
  "/:id/waiter",
  ...staff,
  manage,
  validate([idParam("id"), optionalString("assigned_waiter", { max: 255 })]),
  controller.assignWaiter
);

router.post("/:id/qr", ...staff, manage, validate([idParam("id")]), controller.generateQr);
router.post("/:id/qr/rotate", ...staff, manage, validate([idParam("id")]), controller.rotateQr);
router.post(
  "/:id/pin",
  ...staff,
  manage,
  validate([
    idParam("id"),
    body("pin").isString().matches(/^\d{4}$/),
    body("ttl_minutes").optional().isInt({ min: 0, max: 10080 }),
  ]),
  controller.setPin
);
router.delete("/:id/pin", ...staff, manage, validate([idParam("id")]), controller.clearPin);
router.post("/:id/activate", ...staff, manage, validate([idParam("id")]), controller.activate);
router.post("/:id/close", ...staff, manage, validate([idParam("id")]), controller.close);

module.exports = router;
