const { Router } = require("express");
const { rateLimit } = require("express-rate-limit");
const { validate, body } = require("../utils/validation");
const controller = require("../controllers/qrmenu.controller");
const guestRoutes = require("./guest.routes");
const { MENU_CHANNELS } = require("../services/qrmenu.service");

const router = Router();

/* -------------------------------------------------------------------------- */
/* Limiters                                                                    */
/* -------------------------------------------------------------------------- */

const baseLimiterOptions = {
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: "PUBLIC_RATE_LIMITED",
    message: "Too many requests, please slow down",
  },
};

const sessionLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  ...baseLimiterOptions,
});

const orderLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  ...baseLimiterOptions,
});

const feedbackLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  ...baseLimiterOptions,
});

/* -------------------------------------------------------------------------- */
/* Validators                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * A cart line: item id (+ optional variant / addons / quantity / notes).
 * Prices are NOT part of the contract — the server reprices the cart.
 * `cartItems` is accepted as a legacy alias of `items`.
 */
const cartItems = body().custom((value) => {
  const source = value && typeof value === "object" ? value : {};
  const items = Array.isArray(source.items)
    ? source.items
    : Array.isArray(source.cartItems)
      ? source.cartItems
      : null;

  if (!items) {
    throw new Error("items must be an array of 1 to 60 cart lines");
  }
  if (items.length < 1 || items.length > 60) {
    throw new Error("items must contain 1 to 60 cart lines");
  }

  for (const item of items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error("every cart item must be an object");
    }
    const id = Number(item.item_id ?? item.id);
    if (!Number.isInteger(id) || id <= 0) {
      throw new Error("every cart item needs a numeric item_id");
    }
    const quantity = Number(item.quantity ?? 1);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
      throw new Error("quantity must be an integer between 1 and 50");
    }
  }
  return true;
});

const optionalCartItems = body("items")
  .optional()
  .isArray({ max: 60 })
  .withMessage("must be an array of at most 60 items");

/* -------------------------------------------------------------------------- */
/* Routes                                                                      */
/* -------------------------------------------------------------------------- */

// The guest router is mounted here as well so the guest API is reachable even
// when the app bootstrap only mounts `/api/v1/qrmenu`.
router.use("/guest", guestRoutes);

router.get("/:qrcode/config", controller.getQRMenuConfig);

router.get("/:qrcode", controller.getQRMenuInit);

router.post(
  "/:qrcode/session",
  sessionLimiter,
  validate([
    body("guest_name").optional().isString().isLength({ max: 200 }),
    body("guest_phone").optional().isString().isLength({ max: 20 }),
    body("table_id").optional().isInt({ min: 1 }),
    body("device_id").optional().isString().isLength({ max: 96 }),
  ]),
  controller.createGuestSession
);

router.post(
  "/:qrcode/quote",
  sessionLimiter,
  validate([
    cartItems,
    body("channel").optional().isString().isIn(MENU_CHANNELS).withMessage("unknown channel"),
  ]),
  controller.quoteCart
);

router.post(
  "/:qrcode/place-order",
  orderLimiter,
  validate([
    cartItems,
    body("customer.name").optional().isString().isLength({ max: 200 }),
    body("customer.phone").optional().isString().isLength({ max: 20 }),
    body("table_id").optional().isInt({ min: 1 }),
    body("client_request_id").optional().isString().isLength({ max: 191 }),
    // Phase 2: the ordering channel + optional future pickup time. The
    // service enforces "future" and the takeaway customer requirement.
    body("channel").optional().isString().isIn(MENU_CHANNELS).withMessage("unknown channel"),
    body("pickup_time").optional().isISO8601().withMessage("pickup_time must be an ISO-8601 date"),
    body("pickupTime").optional().isISO8601().withMessage("pickupTime must be an ISO-8601 date"),
  ]),
  controller.placeOrderViaQrMenu
);

router.post(
  "/:qrcode/feedback",
  feedbackLimiter,
  validate([
    body("food_quality").optional().isFloat({ min: 0, max: 5 }),
    body("service").optional().isFloat({ min: 0, max: 5 }),
    body("ambiance").optional().isFloat({ min: 0, max: 5 }),
    body("staff_behavior").optional().isFloat({ min: 0, max: 5 }),
    body("recommend").optional().isFloat({ min: 0, max: 5 }),
    body("name").optional().isString().isLength({ max: 200 }),
    body("phone").optional().isString().isLength({ max: 20 }),
    body("email").optional().isEmail(),
    body("remarks").optional().isString().isLength({ max: 2000 }),
  ]),
  controller.collectFeedback
);

module.exports = router;
