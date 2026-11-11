const { Router } = require("express");

const { isLoggedIn, isAuthenticated,
    authorize,
    isSubscriptionActive,
  } = require("../middlewares/auth.middleware");
  const { PERMISSIONS } = require("../config/permissions.config");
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
  authorize([PERMISSIONS.KITCHEN_VIEW, PERMISSIONS.KITCHEN_VIEW]),
];

// Legacy flat KDS — kept for backward compatibility with the existing frontend.
router.get("/", ...auth, getKitchenOrders);
router.post("/:id", ...auth, updateKitchenOrderItemStatus);

// Station-aware KDS board, analytics and dish tally.
router.get("/kds", ...auth, getKdsBoard);
router.get("/kds/analytics", ...auth, getKdsAnalytics);
router.get("/kds/tally", ...auth, getKdsTally);

module.exports = router;
