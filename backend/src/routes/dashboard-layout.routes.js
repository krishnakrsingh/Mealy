/**
 * Dashboard layout routes — the per-user custom workspace (backlog 16.15).
 */

const { Router } = require("express");

const { isLoggedIn, isAuthenticated, isSubscriptionActive } = require("../middlewares/auth.middleware");
const { validate, body } = require("../utils/validation");
const controller = require("../controllers/dashboard_layout.controller");

const router = Router();

const staff = [isLoggedIn, isAuthenticated, isSubscriptionActive];

router.get("/", ...staff, controller.get);

router.put(
  "/",
  ...staff,
  validate([body("layout").exists().withMessage("the layout is required").isObject()]),
  controller.save
);

// The reset carries no payload; the empty chain keeps the validation gate uniform.
router.delete("/", ...staff, validate([]), controller.reset);

module.exports = router;
