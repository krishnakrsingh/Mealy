const express = require("express");
const { signIn, signOut, getNewAccessToken, removeDeviceAccessToken, getDevices, signUp, stripeProductSubscriptionLookup, stripeWebhook, getSubscriptionDetails, cancelSubscription, forgotPassword, resetPassword, paystackWebhook } = require("../controllers/auth.controller");
const { isLoggedIn, isAuthenticated, hasRefreshToken, authorize } = require("../middlewares/auth.middleware");
const { validate, body } = require("../utils/validation");

const router = express.Router();

// Permissive chains: type-check only when the field is present. Missing
// fields keep the controllers' own 400 `please_provide_required_details`
// response (no required-field 422), so existing clients/tests are unaffected.
router.post("/signin", validate([
  body("username").optional().isString(),
  body("password").optional().isString(),
  body("tenant").optional().isString(),
]), signIn);
router.post("/signup", validate([
  body("biz_name").optional().isString(),
  body("username").optional().isString(),
  body("password").optional().isString(),
]), signUp);
router.post("/signout", isLoggedIn, isAuthenticated, signOut);
router.post("/refresh-token", hasRefreshToken, getNewAccessToken);
router.post("/remove-device", isLoggedIn, isAuthenticated, removeDeviceAccessToken);
router.get("/devices", isLoggedIn, isAuthenticated, getDevices);

router.post("/forgot-password", forgotPassword);
router.post("/reset-password/:token", resetPassword);

// router.get("/subscription-details", isLoggedIn, isAuthenticated, authorize([]), getSubscriptionDetails);
// router.post("/cancel-subscription", isLoggedIn, isAuthenticated, authorize([]), cancelSubscription);
router.get("/subscription-details", isLoggedIn, isAuthenticated, getSubscriptionDetails);
router.post("/cancel-subscription", isLoggedIn, isAuthenticated, cancelSubscription);

router.post("/stripe-product-lookup", isLoggedIn, isAuthenticated, stripeProductSubscriptionLookup)
router.post("/stripe-webhook", stripeWebhook)
router.post("/paystack-webhook", paystackWebhook)

module.exports = router;