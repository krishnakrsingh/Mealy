const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  authorize,
  isSubscriptionActive,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, idParam, body } = require("../utils/validation");
const controller = require("../controllers/commission.controller");

const router = Router();

const auth = [isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.REPORTS_VIEW])];

router.get("/rates", ...auth, controller.listRates);
router.post(
  "/rates",
  ...auth,
  validate([
    body("employee_id").optional({ values: "null" }).isInt({ min: 1 }),
    body("username").optional({ values: "falsy" }).isString().trim().isLength({ max: 191 }),
    body("service_type").optional({ values: "falsy" }).isString().trim().isLength({ max: 64 }),
    body("category_id").optional({ values: "null" }).isInt({ min: 1 }),
    body("rate_type").optional().isIn(["percent", "flat"]),
    body("rate_value").exists().isFloat({ min: 0, max: 1000000 }),
    body("effective_from").exists().isISO8601(),
    body("effective_to").optional({ values: "falsy" }).isISO8601(),
  ]),
  controller.createRate
);
router.patch("/rates/:id", ...auth, validate([idParam("id")]), controller.updateRate);

router.post(
  "/calculate",
  ...auth,
  validate([
    body("from").exists().isISO8601(),
    body("to").exists().isISO8601(),
  ]),
  controller.calculate
);

router.get("/payouts", ...auth, controller.listPayouts);
router.post(
  "/payouts",
  ...auth,
  validate([body("from").exists().isISO8601(), body("to").exists().isISO8601()]),
  controller.createPayout
);
router.post("/payouts/:id/approve", ...auth, validate([idParam("id")]), controller.approvePayout);
router.post("/payouts/:id/pay", ...auth, validate([idParam("id")]), controller.payPayout);

router.get("/report", ...auth, controller.getReport);

module.exports = router;

