const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  authorize,
  isSubscriptionActive,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body, param, query } = require("../utils/validation");
const controller = require("../controllers/shift.controller");

const router = Router();

const auth = [isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([PERMISSIONS.POS_ACCESS])];

router.get(
  "/",
  ...auth,
  validate([
    query("status").optional({ values: "falsy" }).isIn(["open", "closed"]),
    query("username").optional({ values: "falsy" }).isString(),
    query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.getShifts
);

router.get(
  "/open",
  ...auth,
  controller.getOpenShift
);

router.post(
  "/",
  ...auth,
  validate([
    body("opening_float").optional().isFloat({ min: 0 }),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("shift_date").optional({ values: "falsy" }).isISO8601(),
    body("notes").optional({ values: "falsy" }).isString().isLength({ max: 500 }),
  ]),
  controller.openShift
);

router.get(
  "/:id",
  ...auth,
  validate([param("id").isInt({ min: 1 })]),
  controller.getShift
);

router.post(
  "/:id/close",
  ...auth,
  validate([
    param("id").isInt({ min: 1 }),
    body("actual_cash").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("variance_reason").optional({ values: "falsy" }).isString().isLength({ max: 255 }),
    body("notes").optional({ values: "falsy" }).isString().isLength({ max: 500 }),
  ]),
  controller.closeShift
);

module.exports = router;
