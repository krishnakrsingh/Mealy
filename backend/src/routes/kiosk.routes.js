/**
 * Kiosk routes — the self service screen.
 *
 * The whole router is PUBLIC: the screen runs in the browser of a customer
 * who has no staff session. The public code of the screen (`kiosk_code`)
 * identifies the tenant and the short lived session token authenticates
 * every following call.
 *
 * Every mutating endpoint is rate limited and validates its input.
 */

const { Router } = require("express");
const { rateLimit } = require("express-rate-limit");

const { validate, body } = require("../utils/validation");
const controller = require("../controllers/kiosk.controller");

const router = Router();

/* -------------------------------------------------------------------------- */
/* Limiters                                                                    */
/* -------------------------------------------------------------------------- */

const limiterOptions = {
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: "PUBLIC_RATE_LIMITED",
    message: "Too many requests, please slow down",
  },
};

const readLimiter = rateLimit({ windowMs: 60 * 1000, max: 120, ...limiterOptions });
const writeLimiter = rateLimit({ windowMs: 60 * 1000, max: 20, ...limiterOptions });
const orderLimiter = rateLimit({ windowMs: 60 * 1000, max: 10, ...limiterOptions });

/* -------------------------------------------------------------------------- */
/* Validators                                                                  */
/* -------------------------------------------------------------------------- */

const cartItems = body("items").isArray({ min: 1, max: 60 });

/* -------------------------------------------------------------------------- */
/* Public — the screen itself                                                  */
/* -------------------------------------------------------------------------- */

router.post(
  "/session",
  writeLimiter,
  validate([
    body("kiosk_code").isString().trim().isLength({ min: 3, max: 64 }),
    body("device_label").optional({ values: "falsy" }).isString().isLength({ max: 120 }),
    body("table_ref").optional({ values: "falsy" }).isString().isLength({ max: 64 }),
  ]),
  controller.createSession
);

router.get("/menu", readLimiter, controller.getMenu);

router.post(
  "/quote",
  writeLimiter,
  validate([cartItems]),
  controller.quote
);

router.put(
  "/cart",
  writeLimiter,
  validate([cartItems]),
  controller.saveCart
);

router.post(
  "/order",
  orderLimiter,
  validate([
    cartItems,
    body("table_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("notes").optional({ values: "falsy" }).isString().isLength({ max: 250 }),
  ]),
  controller.createOrder
);

router.post(
  "/session/end",
  writeLimiter,
  validate([body("status").optional().isIn(["cancelled", "ordered"])]),
  controller.endSession
);

module.exports = router;
