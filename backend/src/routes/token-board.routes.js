/**
 * Guest "now serving" token board (6.15).
 *
 * Mounted at `/api/v1/token-board`. The board is PUBLIC and read-only: the
 * access key is the outlet's display token (`outlets.display_token`). The
 * payload carries tokens and states only — no prices, no names (the reduction
 * rule of `display.service.js`).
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
const { validate, param, query, idParam } = require("../utils/validation");
const controller = require("../controllers/token_board.controller");
const qrSheetService = require("../services/qr_sheet.service");

const router = Router();

const staff = [isLoggedIn, isAuthenticated, isSubscriptionActive];

/** The board auto-refreshes every few seconds — a generous limit. */
const boardLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: "BOARD_RATE_LIMITED",
    message: "Too many requests, please slow down",
  },
});

router.get(
  "/:outletId",
  boardLimiter,
  validate([
    idParam("outletId"),
    query("token").isString().isLength({ min: 8, max: 64 }),
  ]),
  controller.board
);

router.get(
  "/:outletId/verify",
  boardLimiter,
  validate([
    idParam("outletId"),
    query("token").optional().isString().isLength({ max: 64 }),
  ]),
  controller.verify
);

/** Staff: rotate the public display token of an outlet. */
router.post(
  "/outlets/:outletId/display-token",
  ...staff,
  authorize([PERMISSIONS.SETTINGS_OUTLETS, PERMISSIONS.SETTINGS_STORE]),
  validate([idParam("outletId")]),
  async (req, res, next) => {
    try {
      const result = await qrSheetService.rotateDisplayToken(req.user.tenant_id, Number(req.params.outletId));
      return res.status(200).json({ success: true, ...result });
    } catch (error) {
      if (error && error.status) return next(error);
      console.error(error);
      return next(require("../utils/errors").AppError.internal("INTERNAL_ERROR", "Something went wrong"));
    }
  }
);

module.exports = router;
