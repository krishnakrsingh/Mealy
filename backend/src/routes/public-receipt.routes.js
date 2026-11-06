/**
 * The public receipt.
 *
 * The link is signed and expires; there is nothing else to authenticate.
 */

const { Router } = require("express");
const { rateLimit } = require("express-rate-limit");
const { validate, param } = require("../utils/validation");
const controller = require("../controllers/public_receipt.controller");

const router = Router();

/** A receipt link is a capability token: it is rate limited as well. */
const receiptLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: "RECEIPT_RATE_LIMITED",
    message: "Too many requests, please slow down",
  },
});

router.get(
  "/:token",
  receiptLimiter,
  validate([param("token").isString().isLength({ min: 20, max: 1024 })]),
  controller.show
);

module.exports = router;
