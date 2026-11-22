const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS, KITCHEN_STAGE_SKIP_PERMISSIONS } = require("../config/permissions.config");
const { validate, body, idParam, optionalString, requiredString, bool } = require("../utils/validation");
const {
  listStages,
  createStage,
  updateStage,
  deactivateStage,
  listTemplates,
  createTemplate,
  updateTemplate,
  listRoutes,
  setRoute,
  batchStages,
  advanceItem,
  skipItem,
} = require("../controllers/prep_stage.controller");

const router = Router();

const auth = [isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([PERMISSIONS.KITCHEN_VIEW, PERMISSIONS.KITCHEN_VIEW, PERMISSIONS.SETTINGS_VIEW])];

router.get("/", ...auth, listStages);
router.post(
  "/",
  ...auth,
  validate([
    requiredString("name", { max: 120 }),
    requiredString("code", { max: 30 }),
    optionalString("color", { max: 16 }),
    body("warn_minutes").optional({ values: "falsy" }).isInt({ min: 0, max: 1440 }),
    body("sort_order").optional({ values: "falsy" }).isInt({ min: 0, max: 100000 }),
    body("template_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    bool("is_active").optional(),
  ]),
  createStage
);
router.put(
  "/:id",
  ...auth,
  validate([
    idParam("id"),
    optionalString("name", { max: 120 }),
    optionalString("code", { max: 30 }),
    optionalString("color", { max: 16 }),
    body("warn_minutes").optional({ values: "falsy" }).isInt({ min: 0, max: 1440 }),
    body("sort_order").optional({ values: "falsy" }).isInt({ min: 0, max: 100000 }),
    bool("is_active").optional(),
  ]),
  updateStage
);
router.delete("/:id", ...auth, validate([idParam("id")]), deactivateStage);

router.get("/templates", ...auth, listTemplates);
router.post(
  "/templates",
  ...auth,
  validate([requiredString("name", { max: 120 }), requiredString("code", { max: 30 }), optionalString("description", { max: 255 })]),
  createTemplate
);
router.put(
  "/templates/:id",
  ...auth,
  validate([idParam("id"), optionalString("name", { max: 120 }), optionalString("description", { max: 255 }), bool("is_active").optional()]),
  updateTemplate
);

router.get("/routes", ...auth, listRoutes);
router.put(
  "/routes",
  ...auth,
  validate([
    body("station_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("menu_item_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("stage_ids").isArray({ min: 0, max: 20 }),
  ]),
  setRoute
);

router.get("/batches/:batchId", ...auth, validate([idParam("batchId")]), batchStages);
router.post(
  "/batches/:batchId/items/:itemId/advance",
  ...auth,
  validate([idParam("batchId"), idParam("itemId")]),
  advanceItem
);
router.post(
  "/batches/:batchId/items/:itemId/skip",
  ...auth,
  // RBAC-11: the skip endpoint must be gated by a real catalogue permission,
  // resolved from the database, not by JWT claims that are never present.
  authorize(KITCHEN_STAGE_SKIP_PERMISSIONS),
  validate([idParam("batchId"), idParam("itemId")]),
  skipItem
);

module.exports = router;
