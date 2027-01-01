/**
 * The customer-facing display.
 *
 * The board is INTENTIONALLY PUBLIC (it is a screen at the counter) and
 * read only. The "call a token" endpoint needs a staff session.
 *
 * Why public is acceptable here (unlike the token board, which is keyed
 * by `outlets.display_token`):
 *   - The payload is reduced to token number, state and elapsed time
 *     only — no price, no customer name, no phone, no order id (see the
 *     reduction rule in `display.service.js`, enforced in SQL).
 *   - Responses carry `Cache-Control: no-store` so intermediaries and
 *     shared screens do not cache a live board (see the `noStore`
 *     middleware below).
 *   - Both reads are rate limited (120/min per IP, generous for a
 *     screen that refreshes every few seconds).
 *   - Outlet ids are sequential integers; knowing one reveals only the
 *     already-public `now serving` tokens of that outlet, not any
 *     tenant data. If a tenant needs a keyed screen they should use
 *     `/api/v1/token-board/:outletId?token=<display_token>` instead.
 */

const { Router } = require("express");
const { rateLimit } = require("express-rate-limit");
const { validate, body, param, query } = require("../utils/validation");
const { isLoggedIn, isAuthenticated, isSubscriptionActive, authorize } = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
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

/** The board is live data: keep proxies and shared screens from caching it. */
function noStore(req, res, next) {
  res.setHeader("Cache-Control", "no-store");
  return next();
}

router.get(
  "/:outletId",
  displayLimiter,
  noStore,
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
  noStore,
  validate([param("outletId").isInt({ min: 1 }), query("limit").optional().isInt({ min: 1, max: 50 })]),
  controller.nowServing
);

router.post(
  "/:outletId/call",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.ORDERS_UPDATE, PERMISSIONS.POS_ACCESS]),
  validate([
    param("outletId").isInt({ min: 1 }),
    body("token_no").isString().isLength({ min: 1, max: 32 }),
    body("order_id").optional().isInt({ min: 1 }),
  ]),
  controller.call
);

router.noStore = noStore;
router.displayLimiter = displayLimiter;

module.exports = router;
