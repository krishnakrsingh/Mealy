const { Router } = require("express");

const { isLoggedIn, isAuthenticated,
    authorize,
    isSubscriptionActive,
  } = require("../middlewares/auth.middleware");
  const { SCOPES } = require("../config/user.config");
const {
  getKitchenOrders,
  updateKitchenOrderItemStatus,
  getKdsBoard,
  getKdsAnalytics,
  getKdsTally,
} = require("../controllers/kitchen.controller");

const router = Router();

const auth = [
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.KITCHEN, SCOPES.KITCHEN_DISPLAY]),
];

// Legacy flat KDS — kept for backward compatibility with the existing frontend.
router.get("/", ...auth, getKitchenOrders);
router.post("/:id", ...auth, updateKitchenOrderItemStatus);

// Station-aware KDS board, analytics and dish tally.
router.get("/kds", ...auth, getKdsBoard);
router.get("/kds/analytics", ...auth, getKdsAnalytics);
router.get("/kds/tally", ...auth, getKdsTally);

module.exports = router;
