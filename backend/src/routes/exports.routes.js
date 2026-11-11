/**
 * Export routes — the generic export engine.
 *
 * Mounted at `/api/v1/exports`.
 */

const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, param, query } = require("../utils/validation");
const controller = require("../controllers/export.controller");

const router = Router();

/** The guard chain of every route of this area. */
const guard = [
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.REPORTS_VIEW, PERMISSIONS.SETTINGS_VIEW]),
];

router.get("/entities", ...guard, controller.listEntities);

router.get(
  "/report/:reportId",
  ...guard,
  validate([
    param("reportId").isString().trim().isLength({ min: 1, max: 64 }),
    query("format").optional({ values: "falsy" }).isIn(["csv", "xlsx"]),
    query("type").optional({ values: "falsy" }).isString().trim().isLength({ max: 32 }),
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
  ]),
  controller.exportReport
);

/* The accountant hand-off pack (feature 10.14). Declared before `/:entity`
   so "accountant" is never treated as an exportable entity. */
router.get("/accountant/contents", ...guard, controller.accountantPackContents);

router.get(
  "/accountant",
  ...guard,
  validate([
    query("format").optional({ values: "falsy" }).isIn(["zip", "csv"]),
    query("type").optional({ values: "falsy" }).isString().trim().isLength({ max: 32 }),
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
  ]),
  controller.exportAccountantPack
);

router.get(
  "/:entity/stream",
  ...guard,
  validate([
    param("entity").isString().trim().isLength({ min: 1, max: 64 }),
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
  ]),
  controller.streamEntity
);

router.get(
  "/:entity",
  ...guard,
  validate([
    param("entity").isString().trim().isLength({ min: 1, max: 64 }),
    query("format").optional({ values: "falsy" }).isIn(["csv", "xlsx"]),
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
  ]),
  controller.exportEntity
);

module.exports = router;
