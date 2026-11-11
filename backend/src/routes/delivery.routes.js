/**
 * Delivery: zones, delivery orders, couriers and the aggregator ingestion.
 *
 * Mounted at `/api/v1/delivery`.
 */

const { Router } = require("express");
const { rateLimit } = require("express-rate-limit");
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
  idParam,
  bool,
} = require("../utils/validation");
const controller = require("../controllers/delivery.controller");
const courierController = require("../controllers/courier.controller");
const aggregatorController = require("../controllers/aggregator.controller");

const router = Router();

const staff = [isLoggedIn, isAuthenticated, isSubscriptionActive];
const manage = authorize([PERMISSIONS.ORDERS_VIEW, PERMISSIONS.SETTINGS_VIEW]);
const view = authorize([PERMISSIONS.ORDERS_VIEW, PERMISSIONS.SETTINGS_VIEW]);

const webhookLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: "RATE_LIMITED",
    message: "Too many requests, please slow down",
  },
});

const publicReadLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: "PUBLIC_RATE_LIMITED",
    message: "Too many requests, please slow down",
  },
});
const publicWriteLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: "PUBLIC_RATE_LIMITED",
    message: "Too many requests, please slow down",
  },
});

/* -------------------------------------------------------------------------- */
/* Aggregator webhooks (public, signed)                                        */
/* -------------------------------------------------------------------------- */

router.post(
  "/aggregators/:provider/webhook/:tenantKey",
  webhookLimiter,
  aggregatorController.ingestWebhook
);

/* -------------------------------------------------------------------------- */
/* Guest facing                                                                  */
/* -------------------------------------------------------------------------- */

router.get("/public/:token", publicReadLimiter, controller.getPublicOrder);
router.post(
  "/public/orders",
  publicWriteLimiter,
  validate([
    requiredString("customer_name", { max: 200 }),
    requiredString("customer_phone", { max: 20 }),
    body("latitude").optional().isFloat(),
    body("longitude").optional().isFloat(),
    body("order_amount").optional().isFloat({ min: 0 }),
    /* the guest pick-list in delivery.controller also forwards these
       address fields — without validators they cannot be type/length
       checked, so declare them exactly as the staff route does */
    optionalString("address_line1", { max: 255 }),
    optionalString("address_line2", { max: 255 }),
    optionalString("city", { max: 100 }),
    optionalString("pincode", { max: 15 }),
    optionalString("notes", { max: 500 }),
  ]),
  controller.createPublicOrder
);

/* -------------------------------------------------------------------------- */
/* Aggregator integrations                                                       */
/* -------------------------------------------------------------------------- */

router.get("/aggregators", ...staff, view, aggregatorController.listIntegrations);
router.get("/aggregators/events", ...staff, view, aggregatorController.listWebhookEvents);
router.post(
  "/aggregators",
  ...staff,
  manage,
  validate([
    body("provider").isIn(["zomato", "swiggy", "uber_eats", "glovo", "deliveroo"]),
    optionalString("display_name", { max: 100 }),
    optionalString("webhook_secret", { max: 255 }),
    body("operator_gstin").optional().isString().trim().isLength({ max: 20 }),
    body("outlet_id").optional().isInt({ min: 1 }),
    body("ip_allowlist").optional().isString(),
    bool("is_enabled"),
    bool("auto_accept"),
  ]),
  aggregatorController.createIntegration
);
router.get("/aggregators/:id", ...staff, view, validate([idParam("id")]), aggregatorController.getIntegration);
router.put(
  "/aggregators/:id",
  ...staff,
  manage,
  validate([
    idParam("id"),
    optionalString("display_name", { max: 100 }),
    optionalString("webhook_secret", { max: 255 }),
    body("operator_gstin").optional().isString().trim().isLength({ max: 20 }),
    body("outlet_id").optional().isInt({ min: 1 }),
    body("ip_allowlist").optional().isString(),
    bool("is_enabled"),
    bool("auto_accept"),
  ]),
  aggregatorController.updateIntegration
);
router.delete("/aggregators/:id", ...staff, manage, validate([idParam("id")]), aggregatorController.deleteIntegration);

/* -------------------------------------------------------------------------- */
/* Zones                                                                         */
/* -------------------------------------------------------------------------- */

router.get("/zones", ...staff, view, controller.listZones);
router.post(
  "/zones",
  ...staff,
  manage,
  validate([
    requiredString("name", { max: 150 }),
    body("zone_type").optional().isIn(["polygon", "rectangle", "circle"]),
    body("shape_data").optional().isObject(),
    body("center_lat").optional().isFloat(),
    body("center_lng").optional().isFloat(),
    body("radius_meters").optional().isInt({ min: 1 }),
    body("delivery_fee").optional().isFloat({ min: 0 }),
    body("min_order_amount").optional().isFloat({ min: 0 }),
    body("estimated_minutes").optional().isInt({ min: 1, max: 600 }),
    body("outlet_id").optional().isInt({ min: 1 }),
    bool("is_active"),
  ]),
  controller.createZone
);
router.get("/zones/:id", ...staff, view, validate([idParam("id")]), controller.getZone);
router.put(
  "/zones/:id",
  ...staff,
  manage,
  validate([
    idParam("id"),
    optionalString("name", { max: 150 }),
    body("zone_type").optional().isIn(["polygon", "rectangle", "circle"]),
    body("shape_data").optional().isObject(),
    body("center_lat").optional().isFloat(),
    body("center_lng").optional().isFloat(),
    body("radius_meters").optional().isInt({ min: 1 }),
    body("delivery_fee").optional().isFloat({ min: 0 }),
    body("min_order_amount").optional().isFloat({ min: 0 }),
    body("estimated_minutes").optional().isInt({ min: 1, max: 600 }),
    body("outlet_id").optional().isInt({ min: 1 }),
    bool("is_active"),
  ]),
  controller.updateZone
);
router.delete("/zones/:id", ...staff, manage, validate([idParam("id")]), controller.deleteZone);

router.post(
  "/check-availability",
  ...staff,
  view,
  validate([
    body("latitude").isFloat(),
    body("longitude").isFloat(),
    body("order_amount").optional().isFloat({ min: 0 }),
  ]),
  controller.checkAvailability
);

/* -------------------------------------------------------------------------- */
/* Couriers                                                                      */
/* -------------------------------------------------------------------------- */

router.get("/couriers", ...staff, view, courierController.listCouriers);
router.post(
  "/couriers",
  ...staff,
  manage,
  validate([
    requiredString("name", { max: 200 }),
    body("phone").optional().isString().trim().isLength({ max: 20 }),
    body("email").optional().isEmail(),
    body("vehicle_type").optional().isIn(["bike", "scooter", "car", "bicycle", "foot", "other"]),
    optionalString("vehicle_number", { max: 30 }),
    bool("is_available"),
    bool("is_active"),
  ]),
  courierController.createCourier
);
router.get("/couriers/jobs/available", ...staff, view, courierController.listAvailableJobs);
router.get("/couriers/:id", ...staff, view, validate([idParam("id")]), courierController.getCourier);
router.put(
  "/couriers/:id",
  ...staff,
  manage,
  validate([
    idParam("id"),
    optionalString("name", { max: 200 }),
    body("phone").optional().isString().trim().isLength({ max: 20 }),
    body("email").optional().isEmail(),
    body("vehicle_type").optional().isIn(["bike", "scooter", "car", "bicycle", "foot", "other"]),
    optionalString("vehicle_number", { max: 30 }),
    optionalString("notes", { max: 500 }),
    bool("is_available"),
    bool("is_active"),
  ]),
  courierController.updateCourier
);
router.delete("/couriers/:id", ...staff, manage, validate([idParam("id")]), courierController.deleteCourier);
router.patch(
  "/couriers/:id/availability",
  ...staff,
  manage,
  validate([idParam("id"), bool("is_available")]),
  courierController.setAvailability
);
router.get(
  "/couriers/:id/deliveries",
  ...staff,
  view,
  validate([idParam("id")]),
  courierController.listCourierDeliveries
);

/* -------------------------------------------------------------------------- */
/* Delivery orders                                                               */
/* -------------------------------------------------------------------------- */

router.get("/orders", ...staff, view, controller.listOrders);
router.post(
  "/orders",
  ...staff,
  manage,
  validate([
    requiredString("customer_name", { max: 200 }),
    requiredString("customer_phone", { max: 20 }),
    body("latitude").optional().isFloat(),
    body("longitude").optional().isFloat(),
    body("delivery_zone_id").optional().isInt({ min: 1 }),
    body("order_amount").optional().isFloat({ min: 0 }),
    body("order_amount_minor").optional().isInt({ min: 0 }),
    body("outlet_id").optional().isInt({ min: 1 }),
    body("channel").optional().isIn(["first_party", "aggregator", "website", "phone"]),
    optionalString("address_line1", { max: 255 }),
    optionalString("address_line2", { max: 255 }),
    optionalString("city", { max: 100 }),
    optionalString("pincode", { max: 15 }),
    optionalString("notes", { max: 500 }),
  ]),
  controller.createOrder
);
router.get("/orders/:id", ...staff, view, validate([idParam("id")]), controller.getOrder);
router.patch(
  "/orders/:id/status",
  ...staff,
  manage,
  validate([
    idParam("id"),
    body("status").isIn([
      "pending",
      "accepted",
      "rider_assigned",
      "on_the_way",
      "delivered",
      "failed",
      "cancelled",
    ]),
    optionalString("note", { max: 500 }),
    optionalString("failure_reason", { max: 255 }),
    body("latitude").optional().isFloat(),
    body("longitude").optional().isFloat(),
  ]),
  controller.updateStatus
);
router.post(
  "/orders/:id/courier",
  ...staff,
  manage,
  validate([idParam("id"), body("courier_id").isInt({ min: 1 })]),
  controller.assignCourier
);
router.get("/orders/:id/tracking", ...staff, view, validate([idParam("id")]), controller.listTracking);
router.post(
  "/orders/:id/tracking",
  ...staff,
  manage,
  validate([
    idParam("id"),
    optionalString("status", { max: 50 }),
    optionalString("note", { max: 500 }),
    body("latitude").optional().isFloat(),
    body("longitude").optional().isFloat(),
  ]),
  controller.addTracking
);

module.exports = router;
