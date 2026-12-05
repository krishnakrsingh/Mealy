/**
 * Waitlist.
 *
 * Mounted at `/api/v1/waitlist`.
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
} = require("../utils/validation");
const controller = require("../controllers/waitlist.controller");

const router = Router();

const staff = [isLoggedIn, isAuthenticated, isSubscriptionActive];
const manage = authorize([PERMISSIONS.RESERVATIONS_VIEW, PERMISSIONS.RESERVATIONS_MANAGE]);
const view = authorize([
  PERMISSIONS.RESERVATIONS_VIEW,
  PERMISSIONS.RESERVATIONS_MANAGE,
  PERMISSIONS.RESERVATIONS_VIEW,
]);

const publicWriteLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: "PUBLIC_RATE_LIMITED",
    message: "Too many requests, please slow down",
  },
});

router.post(
  "/public",
  publicWriteLimiter,
  validate([
    requiredString("guest_name", { max: 200 }),
    body("party_size").optional().isInt({ min: 1, max: 100 }),
    body("phone").optional().isString().trim().isLength({ max: 20 }),
    body("email").optional({ values: "falsy" }).isEmail(),
    body("outlet_id").optional().isInt({ min: 1 }),
    optionalString("notes", { max: 500 }),
  ]),
  controller.joinPublicWaitlist
);

router.get("/", ...staff, view, controller.listWaitlist);

router.post(
  "/",
  ...staff,
  manage,
  validate([
    requiredString("guest_name", { max: 200 }),
    body("party_size").optional().isInt({ min: 1, max: 100 }),
    body("phone").optional().isString().trim().isLength({ max: 20 }),
    body("email").optional({ values: "falsy" }).isEmail(),
    body("outlet_id").optional().isInt({ min: 1 }),
    optionalString("notes", { max: 500 }),
  ]),
  controller.joinWaitlist
);

router.get("/:id", ...staff, view, validate([idParam("id")]), controller.getEntry);

router.post(
  "/:id/notify",
  ...staff,
  manage,
  validate([idParam("id"), body("quoted_wait_minutes").optional().isInt({ min: 0, max: 1440 })]),
  controller.notifyEntry
);

router.post(
  "/:id/seat",
  ...staff,
  manage,
  validate([idParam("id"), body("table_id").optional().isInt({ min: 1 })]),
  controller.seatEntry
);

router.post(
  "/:id/cancel",
  ...staff,
  manage,
  validate([idParam("id"), optionalString("reason", { max: 255 })]),
  controller.cancelEntry
);

router.post(
  "/:id/convert",
  ...staff,
  manage,
  validate([
    idParam("id"),
    body("booking_date").optional().isISO8601(),
    body("booking_time").optional().isLength({ min: 4, max: 8 }),
    body("table_id").optional().isInt({ min: 1 }),
    body("duration_minutes").optional().isInt({ min: 15, max: 600 }),
  ]),
  controller.convertToReservation
);

module.exports = router;
