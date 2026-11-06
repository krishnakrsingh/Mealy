const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { SCOPES } = require("../config/user.config");
const { validate, body, param, query } = require("../utils/validation");
const controller = require("../controllers/campaign.controller");

const router = Router();

const auth = [isLoggedIn, isAuthenticated, isSubscriptionActive];
const manageScope = authorize([SCOPES.SETTINGS, SCOPES.CUSTOMERS, SCOPES.MANAGE_CUSTOMERS]);

router.get(
  "/",
  ...auth,
  manageScope,
  validate([
    query("status").optional({ values: "falsy" }).isIn(["draft", "scheduled", "sending", "sent", "cancelled"]),
    query("channel").optional({ values: "falsy" }).isIn(["sms", "email", "whatsapp", "push"]),
    query("page").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("perPage").optional({ values: "falsy" }).isInt({ min: 1, max: 100 }),
  ]),
  controller.listCampaigns
);

router.get(
  "/:id",
  ...auth,
  manageScope,
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.getCampaign
);

router.get(
  "/:id/recipients",
  ...auth,
  manageScope,
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.getRecipients
);

router.post(
  "/",
  ...auth,
  manageScope,
  validate([
    body("name").isString().trim().isLength({ min: 1, max: 200 }),
    body("channel").optional({ values: "falsy" }).isIn(["sms", "email", "whatsapp", "push"]),
    body("audience").optional({ values: "falsy" }).isIn(["all", "segment", "table_list", "manual"]),
    body("audience_filter").optional({ values: "falsy" }),
    body("message_template").optional({ values: "falsy" }).isString().isLength({ max: 20000 }),
    body("scheduled_at").optional({ values: "falsy" }).isISO8601(),
  ]),
  controller.createCampaign
);

router.put(
  "/:id",
  ...auth,
  manageScope,
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.updateCampaign
);

router.delete(
  "/:id",
  ...auth,
  manageScope,
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.deleteCampaign
);

router.post(
  "/:id/send",
  ...auth,
  manageScope,
  validate([
    param("id").isInt({ min: 1 }).withMessage("must be a positive integer"),
    body("dryRun").optional({ values: "falsy" }).isBoolean(),
  ]),
  controller.sendCampaign
);

router.post(
  "/:id/cancel",
  ...auth,
  manageScope,
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.cancelCampaign
);

module.exports = router;
