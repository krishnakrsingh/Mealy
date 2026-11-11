/**
 * Printable QR sheets (A4 per outlet, counter sheet, PNG per table).
 *
 * Mounted at `/api/v1/qr-sheet`.
 */

const { Router } = require("express");
const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, param, query, idParam } = require("../utils/validation");
const controller = require("../controllers/qr_sheet.controller");

const router = Router();

const staff = [isLoggedIn, isAuthenticated, isSubscriptionActive];
const manage = authorize([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.ORDERS_VIEW]);

router.get(
  "/outlets/:outletId",
  ...staff,
  manage,
  validate([
    idParam("outletId"),
    query("format").optional().isIn(["json", "html"]),
  ]),
  controller.outletSheet
);

router.get(
  "/outlets/:outletId/counter",
  ...staff,
  manage,
  validate([
    idParam("outletId"),
    query("format").optional().isIn(["json", "html"]),
  ]),
  controller.counterSheet
);

router.get(
  "/outlets/:outletId/tables",
  ...staff,
  manage,
  validate([idParam("outletId")]),
  controller.listTables
);

router.get(
  "/outlets/:outletId/tables/:tableId/png",
  ...staff,
  manage,
  validate([idParam("outletId"), idParam("tableId")]),
  controller.tablePng
);

router.post(
  "/outlets/:outletId/display-token",
  ...staff,
  manage,
  validate([idParam("outletId")]),
  controller.rotateDisplayToken
);

module.exports = router;
