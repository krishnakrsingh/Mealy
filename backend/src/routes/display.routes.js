/**
 * The customer-facing display.
 *
 * The board is public (it is a screen at the counter) and read only. The
 * "call a token" endpoint needs a staff session.
 */

const { Router } = require("express");
const { rateLimit } = require("express-rate-limit");
const { validate, body, param, query } = require("../utils/validation");
const { isLoggedIn, isAuthenticated, isSubscriptionActive, authorize } = require("../middlewares/auth.middleware");
const { SCOPES } = require("../config/user.config");
const controller = require("../controllers/display.controller");

const router = Router();

/** The display refreshes every few seconds, so it gets a generous limit. */
const displayLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: "DISPLAY_RATE_LIMITED",
    message: "Too many requests, please slow down",
  },
});

router.get(
  "/:outletId",
  displayLimiter,
  validate([
    param("outletId").isInt({ min: 1 }),
    query("timezone").optional().isString().isLength({ max: 64 }),
    query("menu_url").optional().isString().isLength({ max: 512 }),
  ]),
  controller.board
);

router.get(
  "/:outletId/now-serving",
  displayLimiter,
  validate([param("outletId").isInt({ min: 1 }), query("limit").optional().isInt({ min: 1, max: 50 })]),
  controller.nowServing
);

router.post(
  "/:outletId/call",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.ORDERS]),
  validate([
    param("outletId").isInt({ min: 1 }),
    body("token_no").isString().isLength({ min: 1, max: 32 }),
    body("order_id").optional().isInt({ min: 1 }),
  ]),
  controller.call
);

module.exports = router;
