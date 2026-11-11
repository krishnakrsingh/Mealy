/**
 * Loyalty programme and gift cards.
 *
 * Mounted at `/api/v1/loyalty`.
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
  bool,
} = require("../utils/validation");
const controller = require("../controllers/loyalty.controller");
const giftCardController = require("../controllers/gift_card.controller");

const router = Router();

const staff = [isLoggedIn, isAuthenticated, isSubscriptionActive];
const manage = authorize([PERMISSIONS.CUSTOMERS_LOYALTY_MANAGE, PERMISSIONS.CUSTOMERS_VIEW, PERMISSIONS.CUSTOMERS_UPDATE]);

const publicWriteLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: "PUBLIC_RATE_LIMITED",
    message: "Too many requests, please slow down",
  },
});
const view = authorize([
  PERMISSIONS.CUSTOMERS_LOYALTY_MANAGE,
  PERMISSIONS.CUSTOMERS_VIEW,
  PERMISSIONS.CUSTOMERS_VIEW,
  PERMISSIONS.CUSTOMERS_UPDATE,
]);

/* -------------------------------------------------------------------------- */
/* Gift cards                                                                   */
/* -------------------------------------------------------------------------- */

router.get("/gift-cards", ...staff, view, giftCardController.listGiftCards);
router.post(
  "/gift-cards",
  ...staff,
  manage,
  validate([
    body("amount").optional().isFloat({ min: 0 }),
    body("amount_minor").optional().isInt({ min: 1 }),
    optionalString("customer_name", { max: 200 }),
    body("customer_phone").optional().isString().trim().isLength({ max: 20 }),
    body("currency").optional().isString().trim().isLength({ max: 10 }),
    body("expires_at").optional().isISO8601(),
    body("pin").optional().isString().matches(/^\d{4,8}$/),
  ]),
  giftCardController.issueGiftCard
);

router.post(
  "/gift-cards/redeem",
  ...staff,
  manage,
  validate([
    body("card_number").optional().isString().trim().isLength({ min: 4, max: 32 }),
    body("gift_card_id").optional().isInt({ min: 1 }),
    body("amount").optional().isFloat({ min: 0 }),
    body("amount_minor").optional().isInt({ min: 1 }),
    body("pin").optional().isString().trim().isLength({ min: 4, max: 8 }),
    body("order_id").optional().isInt({ min: 1 }),
    body("invoice_id").optional().isInt({ min: 1 }),
  ]),
  giftCardController.redeemGiftCard
);

router.get("/gift-cards/:id", ...staff, view, validate([idParam("id")]), giftCardController.getGiftCard);

router.post(
  "/gift-cards/:id/activate",
  ...staff,
  manage,
  validate([idParam("id"), body("pin").optional().isString().matches(/^\d{4,8}$/)]),
  giftCardController.activateGiftCard
);

router.put(
  "/gift-cards/:id/pin",
  ...staff,
  manage,
  validate([idParam("id"), body("pin").isString().matches(/^\d{4,8}$/)]),
  giftCardController.setPin
);

router.post(
  "/gift-cards/:id/reload",
  ...staff,
  manage,
  validate([
    idParam("id"),
    body("amount").optional().isFloat({ min: 0 }),
    body("amount_minor").optional().isInt({ min: 1 }),
  ]),
  giftCardController.reloadGiftCard
);

router.post(
  "/gift-cards/:id/breakage",
  ...staff,
  manage,
  validate([idParam("id"), optionalString("reason", { max: 255 })]),
  giftCardController.writeOffBreakage
);

router.get(
  "/gift-cards/:id/transactions",
  ...staff,
  view,
  validate([idParam("id")]),
  giftCardController.listTransactions
);

/* -------------------------------------------------------------------------- */
/* Programme                                                                    */
/* -------------------------------------------------------------------------- */

router.get("/program", ...staff, view, controller.getProgram);

router.put(
  "/program",
  ...staff,
  manage,
  validate([
    optionalString("name", { max: 150 }),
    body("mode").optional().isIn(["points", "stamps"]),
    body("currency").optional().isString().trim().isLength({ max: 10 }),
    body("earn_rate").optional().isFloat({ min: 0, max: 1000 }),
    body("redeem_rate").optional().isFloat({ min: 0, max: 1000 }),
    body("min_redemption_points").optional().isInt({ min: 0, max: 1000000 }),
    body("points_expiry_days").optional({ nullable: true }).isInt({ min: 1, max: 3650 }),
    body("birthday_bonus_points").optional().isInt({ min: 0, max: 100000 }),
    body("referral_bonus_points").optional().isInt({ min: 0, max: 100000 }),
    body("referral_invitee_bonus_points").optional().isInt({ min: 0, max: 100000 }),
    bool("is_wallet_enabled"),
    bool("is_active"),
  ]),
  controller.saveProgram
);

/* -------------------------------------------------------------------------- */
/* Tiers                                                                        */
/* -------------------------------------------------------------------------- */

router.get("/tiers", ...staff, view, controller.listTiers);

router.post(
  "/tiers",
  ...staff,
  manage,
  validate([
    requiredString("name", { max: 100 }),
    body("min_lifetime_points").optional().isInt({ min: 0 }),
    body("earn_multiplier").optional().isFloat({ min: 0, max: 100 }),
    body("redeem_rate").optional().isFloat({ min: 0, max: 1000 }),
    body("sort_order").optional().isInt({ min: 0, max: 100000 }),
  ]),
  controller.createTier
);

router.put(
  "/tiers/:id",
  ...staff,
  manage,
  validate([
    idParam("id"),
    optionalString("name", { max: 100 }),
    body("min_lifetime_points").optional().isInt({ min: 0 }),
    body("earn_multiplier").optional().isFloat({ min: 0, max: 100 }),
    body("redeem_rate").optional().isFloat({ min: 0, max: 1000 }),
    body("sort_order").optional().isInt({ min: 0, max: 100000 }),
  ]),
  controller.updateTier
);

router.delete("/tiers/:id", ...staff, manage, validate([idParam("id")]), controller.deleteTier);

/* -------------------------------------------------------------------------- */
/* CRM                                                                           */
/* -------------------------------------------------------------------------- */

router.get("/customers", ...staff, view, controller.lookupCustomers);
router.get("/customers/ranking", ...staff, view, controller.getSpendRanking);
router.get("/customers/birthdays", ...staff, view, controller.getBirthdayReport);
router.get(
  "/customers/:phone/history",
  ...staff,
  view,
  validate([param("phone").isString().trim().isLength({ min: 3, max: 20 })]),
  controller.getVisitHistory
);
router.put(
  "/customers/:phone",
  ...staff,
  manage,
  validate([
    param("phone").isString().trim().isLength({ min: 3, max: 20 }),
    optionalString("name", { max: 200 }),
    body("email").optional().isEmail(),
    body("birth_date").optional({ nullable: true }).isISO8601(),
    optionalString("referral_source", { max: 120 }),
    bool("marketing_opt_in"),
    bool("is_member"),
  ]),
  controller.updateCustomerProfile
);

/* -------------------------------------------------------------------------- */
/* Memberships                                                                  */
/* -------------------------------------------------------------------------- */

router.get("/members", ...staff, view, controller.listMembers);

router.post(
  "/members/public",
  publicWriteLimiter,
  validate([
    requiredString("phone", { max: 20 }),
    optionalString("name", { max: 200 }),
    body("email").optional().isEmail(),
    body("birth_date").optional().isISO8601(),
    optionalString("referral_code", { max: 32 }),
  ]),
  controller.joinPublicProgram
);

router.post(
  "/members",
  ...staff,
  manage,
  validate([
    requiredString("phone", { max: 20 }),
    optionalString("name", { max: 200 }),
    body("email").optional().isEmail(),
    body("birth_date").optional().isISO8601(),
    optionalString("referral_code", { max: 32 }),
  ]),
  controller.joinProgram
);

router.get("/members/lookup", ...staff, view, controller.lookupMember);

router.get("/members/:id", ...staff, view, validate([idParam("id")]), controller.getMember);

router.put(
  "/members/:id",
  ...staff,
  manage,
  validate([
    idParam("id"),
    optionalString("name", { max: 200 }),
    body("email").optional().isEmail(),
    body("birth_date").optional({ nullable: true }).isISO8601(),
    body("status").optional().isIn(["active", "blocked", "opted_out"]),
    body("wallet_balance").optional().isFloat({ min: 0 }),
  ]),
  controller.updateMember
);

router.delete("/members/:id", ...staff, manage, validate([idParam("id")]), controller.deleteMember);

router.get(
  "/members/:id/transactions",
  ...staff,
  view,
  validate([idParam("id")]),
  controller.listTransactions
);

router.post(
  "/members/:id/adjust",
  ...staff,
  manage,
  validate([
    idParam("id"),
    body("points").isInt({ min: -1000000, max: 1000000 }),
    body("type").optional().isIn(["adjust", "bonus", "expire", "refund"]),
    optionalString("description", { max: 255 }),
  ]),
  controller.adjustPoints
);

router.post(
  "/members/:id/redeem",
  ...staff,
  manage,
  validate([
    idParam("id"),
    body("points").isInt({ min: 1, max: 1000000 }),
    body("order_id").optional().isInt({ min: 1 }),
    body("invoice_id").optional().isInt({ min: 1 }),
  ]),
  controller.redeemPoints
);

router.post(
  "/members/:id/birthday-bonus",
  ...staff,
  manage,
  validate([idParam("id")]),
  controller.grantBirthdayBonus
);

/* -------------------------------------------------------------------------- */
/* FEA-06: feedback -> auto-join loyalty + earn backfill                      */
/* -------------------------------------------------------------------------- */

router.post(
  "/members/auto-join-feedback",
  ...staff,
  view,
  validate([
    body("phone").isString({ min: 1 }).trim(),
    body("name").optional().isString({ max: 200 }),
    body("email").optional().isEmail(),
    body("order_id").optional().isInt({ min: 1 }),
    body("invoice_id").optional().isInt({ min: 1 }),
  ]),
  async (req, res, next) => {
    try {
      const loyaltyService = require("../services/loyalty.service");
      const result = await loyaltyService.autoJoinLoyaltyOnFeedbackDB(req.user.tenant_id, req.body || {});
      return res.status(200).json({ success: true, data: result });
    } catch (error) {
      if (error && error.status) return next(error);
      console.error(error);
      return res.status(500).json({ success: false, code: "INTERNAL_ERROR", message: "Something went wrong" });
    }
  }
);

module.exports = router;
