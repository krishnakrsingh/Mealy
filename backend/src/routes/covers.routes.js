const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  authorize,
  isSubscriptionActive,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, param, body } = require("../utils/validation");
const controller = require("../controllers/cover.controller");

const router = Router();

const auth = [isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([PERMISSIONS.POS_ACCESS, PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.REPORTS_VIEW])];

router.get("/", ...auth, controller.list);
router.get("/takings", ...auth, controller.takings);
router.post(
  "/lapse",
  ...auth,
  validate([
    body("dry_run").optional().isBoolean(),
    body("business_date").optional({ values: "falsy" }).isISO8601(),
  ]),
  controller.lapse
);
router.get("/:code", ...auth, validate([param("code").isString().isLength({ min: 4, max: 32 })]), controller.getByCode);
router.post(
  "/sell",
  ...auth,
  validate([
    body("outlet_id").optional({ values: "null" }).isInt({ min: 1 }),
    body("amount_minor").exists().isInt({ min: 1 }),
    body("guests").optional().isInt({ min: 1, max: 1000 }),
    body("guest_name").optional({ values: "falsy" }).isString().trim().isLength({ max: 191 }),
    body("guest_phone").optional({ values: "falsy" }).isString().trim().isLength({ max: 32 }),
    body("method_type").optional({ values: "falsy" }).isString().trim().isLength({ max: 32 }),
    body("business_date").optional({ values: "falsy" }).isISO8601(),
  ]),
  controller.sell
);
router.post(
  "/redeem",
  ...auth,
  validate([
    body("code").exists().isString().trim().isLength({ min: 4, max: 32 }),
    body("invoice_id").optional({ values: "null" }).isInt({ min: 1 }),
    body("order_id").optional({ values: "null" }).isInt({ min: 1 }),
    body("amount_minor").optional({ values: "null" }).isInt({ min: 1 }),
    body("due_minor").optional().isInt({ min: 0 }),
  ]),
  controller.redeem
);

module.exports = router;

