/**
 * Held orders / POS drafts (feature 1.15).
 *
 * Mounted at `/api/v1/held-orders`. A hold is a parked cart that any terminal
 * in the tenant can recall; the draft endpoints back the POS draft drawer and
 * replace its `localStorage` copy with a server-side record.
 */

const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, idParam, body, query } = require("../utils/validation");
const controller = require("../controllers/held_order.controller");

const router = Router();

const guard = [
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.POS_ACCESS, PERMISSIONS.ORDERS_VIEW]),
];

router.get(
  "/",
  ...guard,
  validate([
    query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("table_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.list
);

router.get("/drafts", ...guard, controller.listDrafts);

router.put(
  "/drafts",
  ...guard,
  validate([body("drafts").isArray({ max: 200 })]),
  controller.syncDrafts
);

router.post(
  "/",
  ...guard,
  validate([
    body("cart").isArray({ min: 1, max: 200 }),
    body("title").optional({ values: "falsy" }).isString().trim().isLength({ max: 150 }),
    body("client_ref").optional({ values: "falsy" }).isString().trim().isLength({ max: 64 }),
    body("table_id").optional({ values: "null" }).isInt({ min: 1 }),
    body("outlet_id").optional({ values: "null" }).isInt({ min: 1 }),
    body("customer_id").optional({ values: "falsy" }).isString().trim().isLength({ max: 20 }),
    body("expires_in_minutes").optional({ values: "falsy" }).isInt({ min: 1, max: 1440 }),
  ]),
  controller.hold
);

router.get("/:id", ...guard, validate([idParam("id")]), controller.get);
router.post("/:id/recall", ...guard, validate([idParam("id")]), controller.recall);
router.delete("/:id", ...guard, validate([idParam("id")]), controller.discard);

module.exports = router;
