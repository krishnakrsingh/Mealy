const { Router } = require("express");
const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");

const {
  addInventoryItem,
  getInventoryItems,
  updateInventoryItem,
  deleteInventoryItem,
  addInventoryItemStockMovement,
  getInventoryLogs,
  getInventoryDashboardData
} = require("../controllers/inventory.controller.js");

const router = Router();

router.post(
  "/add-item",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.INVENTORY_VIEW]),
  addInventoryItem
);

router.get(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.INVENTORY_VIEW]),
  getInventoryItems
);

router.put(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.INVENTORY_VIEW]),
  updateInventoryItem
);

router.patch(
  "/:id/add-stock-movement",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.INVENTORY_VIEW]),
  addInventoryItemStockMovement
);

router.delete(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.INVENTORY_VIEW]),
  deleteInventoryItem
);

router.get(
  "/logs",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.INVENTORY_VIEW]),
  getInventoryLogs
);

router.get(
  "/dashboard",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.INVENTORY_VIEW]),
  getInventoryDashboardData
);

module.exports = router;
