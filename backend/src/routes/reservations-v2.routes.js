/**
 * Reservations v2.
 *
 * Mounted at `/api/v1/reservations` — the same path the legacy router uses.
 * The legacy router is re-exported here so the legacy endpoints keep working
 * whether the legacy mount or this mount answers first. Everything below the
 * `/v2` prefix is the new reservation engine.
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
const controller = require("../controllers/reservation_v2.controller");
const legacyRouter = require("./reservation.routes.js");

const router = Router();

// --- legacy endpoints (unchanged behaviour) ---------------------------------
router.use(legacyRouter);

// --- v2 ---------------------------------------------------------------------
const staff = [isLoggedIn, isAuthenticated, isSubscriptionActive];
const manage = authorize([
  PERMISSIONS.RESERVATIONS_MANAGE,
  PERMISSIONS.RESERVATIONS_CREATE,
  PERMISSIONS.RESERVATIONS_UPDATE,
  PERMISSIONS.RESERVATIONS_CANCEL,
]);
const view = authorize([
  PERMISSIONS.RESERVATIONS_VIEW,
  PERMISSIONS.RESERVATIONS_MANAGE,
]);

const bookingDate = body("booking_date").isISO8601();
const bookingTime = body("booking_time").isLength({ min: 4, max: 8 });

const baseLimiterOptions = {
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: "PUBLIC_RATE_LIMITED",
    message: "Too many requests, please slow down",
  },
};
const publicReadLimiter = rateLimit({ windowMs: 60 * 1000, max: 120, ...baseLimiterOptions });
const publicWriteLimiter = rateLimit({ windowMs: 60 * 1000, max: 20, ...baseLimiterOptions });

/* --- public (guest facing) -------------------------------------------------- */

router.post(
  "/v2/public/bookings",
  publicWriteLimiter,
  validate([
    bookingDate,
    bookingTime,
    body("guest_name").isString().trim().isLength({ min: 1, max: 200 }),
    body("people_count").isInt({ min: 1, max: 100 }),
    body("guest_email").optional().isEmail(),
    body("phone").optional().isString().trim().isLength({ min: 6, max: 20 }),
    body("occasion").optional().isString().trim().isLength({ max: 120 }),
    optionalString("client_notes", { max: 500 }),
  ]),
  controller.createPublicReservation
);

router.get("/v2/public/slots", publicReadLimiter, controller.listPublicSlots);
router.get("/v2/public/:token", publicReadLimiter, controller.getPublicReservation);
router.post(
  "/v2/public/:token/cancel",
  publicWriteLimiter,
  validate([optionalString("reason", { max: 255 })]),
  controller.cancelPublicReservation
);

/* --- slots ------------------------------------------------------------------ */

router.get("/v2/slots", ...staff, view, controller.listSlots);
router.post(
  "/v2/slots",
  ...staff,
  manage,
  validate([
    bookingDate,
    body("outlet_id").optional().isInt({ min: 1 }),
    body("slot_times").optional().isArray({ max: 100 }),
    body("start_time").optional().isString(),
    body("end_time").optional().isString(),
    body("interval_minutes").optional().isInt({ min: 5, max: 240 }),
  ]),
  controller.ensureSlots
);

router.get("/v2/overbooking-report", ...staff, view, controller.overbookingReport);
router.get("/v2/next-available", ...staff, view, controller.nextAvailable);

/* --- listings --------------------------------------------------------------- */

router.get("/v2", ...staff, view, controller.listReservations);
router.get("/v2/calendar", ...staff, view, controller.getCalendar);
router.get("/v2/search", ...staff, view, controller.searchReservations);

/* --- lifecycle -------------------------------------------------------------- */

router.post(
  "/v2",
  ...staff,
  manage,
  validate([
    bookingDate,
    bookingTime,
    body("people_count").isInt({ min: 1, max: 100 }),
    body("guest_name").optional().isString().trim().isLength({ max: 200 }),
    body("guest_email").optional().isEmail(),
    body("table_id").optional().isInt({ min: 1 }),
    body("outlet_id").optional().isInt({ min: 1 }),
    body("duration_minutes").optional().isInt({ min: 15, max: 600 }),
    body("deposit_amount").optional().isFloat({ min: 0 }),
    optionalString("occasion", { max: 120 }),
    optionalString("owner_notes", { max: 500 }),
    optionalString("client_notes", { max: 500 }),
    optionalString("cancellation_policy", { max: 500 }),
  ]),
  controller.createReservation
);

router.get("/v2/:id", ...staff, view, validate([idParam("id")]), controller.getReservation);

router.put(
  "/v2/:id",
  ...staff,
  manage,
  validate([
    idParam("id"),
    body("booking_date").optional().isISO8601(),
    body("booking_time").optional().isLength({ min: 4, max: 8 }),
    body("people_count").optional().isInt({ min: 1, max: 100 }),
    body("table_id").optional({ nullable: true }).isInt({ min: 1 }),
    body("duration_minutes").optional().isInt({ min: 15, max: 600 }),
    body("deposit_amount").optional().isFloat({ min: 0 }),
    optionalString("guest_name", { max: 200 }),
    optionalString("occasion", { max: 120 }),
    optionalString("owner_notes", { max: 500 }),
    optionalString("client_notes", { max: 500 }),
    optionalString("cancellation_policy", { max: 500 }),
  ]),
  controller.updateReservation
);

router.post(
  "/v2/:id/confirm",
  ...staff,
  manage,
  validate([idParam("id"), body("table_id").optional().isInt({ min: 1 })]),
  controller.confirmReservation
);

router.post(
  "/v2/:id/seat",
  ...staff,
  manage,
  validate([idParam("id"), body("table_id").optional().isInt({ min: 1 })]),
  controller.seatReservation
);

router.post(
  "/v2/:id/complete",
  ...staff,
  manage,
  validate([idParam("id")]),
  controller.completeReservation
);

router.post(
  "/v2/:id/cancel",
  ...staff,
  manage,
  validate([idParam("id"), optionalString("reason", { max: 255 })]),
  controller.cancelReservation
);

router.post(
  "/v2/:id/no-show",
  ...staff,
  manage,
  validate([idParam("id")]),
  controller.markNoShow
);

router.post(
  "/v2/:id/table",
  ...staff,
  manage,
  validate([idParam("id"), body("table_id").optional({ nullable: true }).isInt({ min: 1 })]),
  controller.assignTable
);

router.post(
  "/v2/:id/reminder",
  ...staff,
  manage,
  validate([idParam("id"), body("window").optional().isIn(["24h", "2h"])]),
  controller.sendReminder
);

module.exports = router;
