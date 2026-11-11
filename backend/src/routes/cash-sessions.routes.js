const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  authorize,
  isSubscriptionActive,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body, param, query } = require("../utils/validation");
const controller = require("../controllers/cashsession.controller");

const router = Router();

const auth = [isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([PERMISSIONS.POS_ACCESS])];

router.get(
  "/",
  ...auth,
  validate([
    query("status").optional({ values: "falsy" }).isIn(["open", "closed"]),
    query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.getCashSessions
);

router.get(
  "/open",
  ...auth,
  validate([query("mine").optional({ values: "falsy" }).isIn(["0", "1"])]),
  controller.getOpenCashSession
);

router.post(
  "/",
  ...auth,
  validate([
    body("opening_float").optional().isFloat({ min: 0 }),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("shift_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("balances").optional().isArray(),
  ]),
  controller.openCashSession
);

router.get(
  "/:id",
  ...auth,
  validate([param("id").isInt({ min: 1 })]),
  controller.getCashSession
);

router.post(
  "/:id/close",
  ...auth,
  validate([
    param("id").isInt({ min: 1 }),
    body("actual_amount").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("balances").optional().isArray(),
    body("variance_reason").optional({ values: "falsy" }).isString().isLength({ max: 255 }),
  ]),
  controller.closeCashSession
);

router.post(
  "/:id/movements",
  ...auth,
  validate([
    param("id").isInt({ min: 1 }),
    body("movement_type").isIn(["in", "out"]),
    body("amount").isFloat({ min: 0.01 }),
    body("reason").optional({ values: "falsy" }).isString().isLength({ max: 255 }),
  ]),
  controller.addCashMovement
);

module.exports = router;
