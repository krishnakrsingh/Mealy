/**
 * Customer accounts — the customer portal API.
 *
 * The customer identity is separate from the staff identity: the customer
 * token carries `typ: "customer"` and no username, so it can never be used
 * on a staff route, and a staff token can never be used here.
 *
 * The public endpoints (register / sign in / verify / password reset) are rate
 * limited and the sign-in attempts are additionally locked out in the
 * database after a number of failures.
 */

const { Router } = require("express");
const { rateLimit } = require("express-rate-limit");
const { validate, body, param, query } = require("../utils/validation");
const { isLoggedIn, isAuthenticated } = require("../middlewares/auth.middleware");
const accounts = require("../services/customer_account.service");
const controller = require("../controllers/customer_account.controller");

const router = Router();

/* -------------------------------------------------------------------------- */
/* Limiters                                                                     */
/* -------------------------------------------------------------------------- */

const limiterOptions = {
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: "CUSTOMER_RATE_LIMITED",
    message: "Too many attempts, please try again later",
  },
};

const registerLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, ...limiterOptions });
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 20, ...limiterOptions });
const codeLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, ...limiterOptions });

/* -------------------------------------------------------------------------- */
/* The customer guard                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Authenticate the request as a customer and expose it as `req.customer`.
 *
 * The tenant is taken from the account row (never from the request), and the
 * session must still be alive: a revoked or expired session is rejected.
 *
 * @see customer_account.service.requireCustomer
 */
const requireCustomer = accounts.requireCustomer;

/** The guard chain of a signed-in customer endpoint.
 *
 * `isAuthenticated` is deliberately absent: it is the STAFF guard and applies
 * staff semantics (token version, tenant row, staff scopes) to a token that was
 * never minted for the staff API. `requireCustomer` verifies the customer token
 * itself, against the customer audience and the customer session row.
 */
const customerAuth = [isLoggedIn, requireCustomer];

/* -------------------------------------------------------------------------- */
/* Validators                                                                   */
/* -------------------------------------------------------------------------- */

const tenantId = body("tenant_id").isInt({ min: 1 }).withMessage("must be a restaurant id");
const email = body("email").isEmail().withMessage("must be an e-mail address");
const password = body("password").isString().isLength({ min: 8, max: 128 });

/* -------------------------------------------------------------------------- */
/* Public endpoints                                                             */
/* -------------------------------------------------------------------------- */

router.post(
  "/register",
  registerLimiter,
  validate([
    tenantId,
    email,
    password,
    body("name").optional().isString().isLength({ max: 200 }),
    body("phone").optional().isString().isLength({ max: 20 }),
    body("guest_session_token").optional().isString().isLength({ max: 96 }),
  ]),
  controller.register
);

router.post(
  "/login",
  loginLimiter,
  validate([
    tenantId,
    body("identifier").isString().isLength({ min: 3, max: 255 }),
    body("password").isString().isLength({ min: 1, max: 128 }),
  ]),
  controller.login
);

router.post(
  "/refresh",
  loginLimiter,
  validate([
    tenantId,
    body("refresh_token").isString().isLength({ min: 10, max: 512 }),
  ]),
  controller.refresh
);

router.post(
  "/verify-email",
  codeLimiter,
  validate([
    tenantId,
    email,
    body("code").isString().isLength({ min: 4, max: 12 }),
  ]),
  controller.verifyEmail
);

router.post(
  "/resend-verification",
  codeLimiter,
  validate([tenantId, email]),
  controller.resendVerification
);

router.post(
  "/password-reset/request",
  codeLimiter,
  validate([tenantId, email]),
  controller.requestPasswordReset
);

router.post(
  "/password-reset/confirm",
  codeLimiter,
  validate([
    tenantId,
    email,
    body("code").isString().isLength({ min: 4, max: 12 }),
    password,
  ]),
  controller.resetPassword
);

/* -------------------------------------------------------------------------- */
/* The signed-in customer                                                       */
/* -------------------------------------------------------------------------- */

router.post(
  "/logout",
  ...customerAuth,
  validate([body("session_id").optional().isInt({ min: 1 })]),
  controller.logout
);

router.get("/me", ...customerAuth, controller.me);

router.patch(
  "/me",
  ...customerAuth,
  validate([
    body("name").optional().isString().isLength({ max: 200 }),
    body("email").optional().isEmail(),
    body("phone").optional().isString().isLength({ max: 20 }),
  ]),
  controller.updateMe
);

router.delete(
  "/me",
  ...customerAuth,
  validate([body("reason").optional().isString().isLength({ max: 200 })]),
  controller.deleteMe
);

router.post(
  "/me/password",
  ...customerAuth,
  validate([
    body("current_password").isString().isLength({ min: 1, max: 128 }),
    password,
  ]),
  controller.changePassword
);

router.get("/sessions", ...customerAuth, controller.sessions);

router.delete(
  "/sessions/:sessionId",
  ...customerAuth,
  validate([param("sessionId").isInt({ min: 1 })]),
  controller.revokeSession
);

/* -------------------------------------------------------------------------- */
/* The portal                                                                   */
/* -------------------------------------------------------------------------- */

router.get("/portal/profile", ...customerAuth, controller.profile);

router.get("/portal/loyalty", ...customerAuth, controller.loyalty);

router.get("/portal/gift-cards", ...customerAuth, controller.giftCards);

router.get(
  "/portal/orders",
  ...customerAuth,
  validate([
    query("page").optional().isInt({ min: 1 }),
    query("perPage").optional().isInt({ min: 1, max: 50 }),
  ]),
  controller.orders
);

router.get(
  "/portal/orders/:orderId",
  ...customerAuth,
  validate([param("orderId").isInt({ min: 1 })]),
  controller.order
);

router.post(
  "/portal/orders/:orderId/receipt-link",
  ...customerAuth,
  validate([
    param("orderId").isInt({ min: 1 }),
    body("ttl_hours").optional().isInt({ min: 1, max: 720 }),
  ]),
  controller.orderReceiptLink
);

router.get("/portal/favourites", ...customerAuth, controller.favourites);

router.post(
  "/portal/favourites",
  ...customerAuth,
  validate([body("menu_item_id").isInt({ min: 1 })]),
  controller.addFavourite
);

router.delete(
  "/portal/favourites/:menuItemId",
  ...customerAuth,
  validate([param("menuItemId").isInt({ min: 1 })]),
  controller.removeFavourite
);

router.get("/portal/reservations", ...customerAuth, controller.reservations);

module.exports = router;
