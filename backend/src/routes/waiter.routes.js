/**
 * Waiter routes — the tablet workflow of a waiter.
 */

const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body, param } = require("../utils/validation");
const controller = require("../controllers/waiter.controller");

const router = Router();

const staff = [isLoggedIn, isAuthenticated, isSubscriptionActive];
const scopes = authorize([PERMISSIONS.POS_ACCESS, PERMISSIONS.ORDERS_VIEW]);

const cartItems = body("items").isArray({ min: 1, max: 60 });

/* -------------------------------------------------------------------------- */
/* The screen of the waiter                                                    */
/* -------------------------------------------------------------------------- */

router.get("/bootstrap", ...staff, scopes, controller.getBootstrap);
router.get("/tables", ...staff, scopes, controller.getTables);
router.get("/sections", ...staff, scopes, controller.getSections);

/* -------------------------------------------------------------------------- */
/* The checks of the waiter                                                    */
/* -------------------------------------------------------------------------- */

router.get("/checks", ...staff, scopes, controller.listMyChecks);

router.post(
  "/checks",
  ...staff,
  scopes,
  validate([
    body("table_id").isInt({ min: 1 }),
    body("notes").optional({ values: "falsy" }).isString().isLength({ max: 250 }),
    body("order_type").optional().isIn(["dine_in", "takeaway", "counter"]),
    body("items").optional().isArray({ max: 60 }),
  ]),
  controller.openCheck
);

router.get(
  "/checks/:id",
  ...staff,
  scopes,
  validate([param("id").isInt({ min: 1 })]),
  controller.getCheck
);

router.post(
  "/checks/:id/items",
  ...staff,
  scopes,
  validate([param("id").isInt({ min: 1 }), cartItems]),
  controller.addItems
);

router.post(
  "/checks/:id/send-to-kitchen",
  ...staff,
  scopes,
  validate([param("id").isInt({ min: 1 })]),
  controller.sendToKitchen
);

router.post(
  "/checks/:id/request-payment",
  ...staff,
  scopes,
  validate([
    param("id").isInt({ min: 1 }),
    body("note").optional({ values: "falsy" }).isString().isLength({ max: 255 }),
  ]),
  controller.requestPayment
);

/* -------------------------------------------------------------------------- */
/* The counter                                                                 */
/* -------------------------------------------------------------------------- */

router.get("/payment-requests", ...staff, scopes, controller.listPaymentRequests);

router.patch(
  "/payment-requests/:id",
  ...staff,
  scopes,
  validate([
    param("id").isInt({ min: 1 }),
    body("status").isIn(["accepted", "cancelled"]),
  ]),
  controller.respondToPaymentRequest
);

module.exports = router;
