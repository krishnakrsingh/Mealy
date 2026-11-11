const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body, idParam, requiredString, optionalString, bool } = require("../utils/validation");
const {
  listMessages,
  badge,
  createMessage,
  resolveMessage,
} = require("../controllers/kitchen_message.controller");

const router = Router();

const auth = [isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([PERMISSIONS.KITCHEN_VIEW, PERMISSIONS.KITCHEN_VIEW, PERMISSIONS.ORDERS_VIEW])];

router.get("/", ...auth, listMessages);
router.get("/badge", ...auth, badge);
router.post(
  "/",
  ...auth,
  validate([
    body("order_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("batch_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    requiredString("message", { max: 500 }),
    body("severity").optional({ values: "falsy" }).isIn(["info", "warning", "critical"]),
    optionalString("to_username", { max: 255 }),
    bool("broadcast").optional(),
  ]),
  createMessage
);
router.post("/:id/resolve", ...auth, validate([idParam("id")]), resolveMessage);

module.exports = router;
