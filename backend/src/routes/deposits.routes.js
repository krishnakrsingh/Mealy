const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  authorize,
  isSubscriptionActive,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, idParam, param, body } = require("../utils/validation");
const controller = require("../controllers/deposit.controller");

const router = Router();

const auth = [isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([PERMISSIONS.POS_ACCESS, PERMISSIONS.SETTINGS_VIEW])];

router.get("/", ...auth, controller.list);
router.post(
  "/",
  ...auth,
  validate([
    body("order_id").optional({ values: "null" }).isInt({ min: 1 }),
    body("reservation_id").optional({ values: "null" }).isInt({ min: 1 }),
    body("amount_minor").exists().isInt({ min: 1 }),
    body("method_type").optional({ values: "falsy" }).isString().trim().isLength({ max: 32 }),
    body("payment_method_id").optional({ values: "null" }).isInt({ min: 1 }),
    body("note").optional({ values: "falsy" }).isString().isLength({ max: 2000 }),
  ]),
  controller.create
);
router.post("/orders/:orderId/reconcile", ...auth, validate([param("orderId").isInt({ min: 1 })]), controller.reconcile);
router.post("/:id/refund", ...auth, validate([idParam("id")]), controller.refund);

module.exports = router;

