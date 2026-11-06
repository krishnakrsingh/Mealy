/**
 * The loyalty wallet API.
 *
 * Every endpoint needs a signed-in customer. The Apple pass and the Google
 * Wallet object are produced here; the frontend only renders the buttons.
 */

const { Router } = require("express");
const { validate, body } = require("../utils/validation");
const { isLoggedIn, isAuthenticated } = require("../middlewares/auth.middleware");
const accounts = require("../services/customer_account.service");
const controller = require("../controllers/wallet.controller");

const router = Router();

/** The guard chain of a signed-in customer endpoint.
 *
 * `isAuthenticated` is deliberately absent: it is the STAFF guard. A customer
 * token is verified by `requireCustomer`, against the customer audience and the
 * customer session row.
 */
const customerAuth = [isLoggedIn, accounts.requireCustomer];

router.get("/status", ...customerAuth, controller.status);

// The pass and the object are derived from the account — the request carries
// no input of its own.
router.post("/apple/pass", ...customerAuth, validate([]), controller.applePass);

router.post("/google/object", ...customerAuth, validate([]), controller.googleObject);

router.post(
  "/device-token",
  ...customerAuth,
  validate([
    body("platform").isIn(["apple", "google"]),
    body("device_token").isString().isLength({ min: 8, max: 255 }),
    body("membership_id").optional().isInt({ min: 1 }),
  ]),
  controller.deviceToken
);

router.post("/refresh", ...customerAuth, validate([]), controller.refresh);

module.exports = router;
