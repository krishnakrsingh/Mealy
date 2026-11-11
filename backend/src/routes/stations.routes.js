const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body, param, idParam, requiredString, optionalString, bool } = require("../utils/validation");
const {
  listStations,
  getStation,
  createStation,
  updateStation,
  deleteStation,
  setDefaultStation,
  listDishRoutes,
  setDishRoutes,
  deleteDishRoute,
} = require("../controllers/station.controller");

const router = Router();

const auth = [isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([PERMISSIONS.KITCHEN_VIEW, PERMISSIONS.KITCHEN_VIEW])];

// Dish routing (must be declared before "/:id").
router.get("/routes", ...auth, listDishRoutes);
router.put("/routes/:menuItemId", ...auth, validate([idParam("menuItemId")]), setDishRoutes);
router.delete("/routes/:id", ...auth, validate([idParam("id")]), deleteDishRoute);

router.get("/", ...auth, listStations);
router.post(
  "/",
  ...auth,
  validate([
    requiredString("name", { max: 120 }),
    requiredString("code", { max: 30 }),
    optionalString("description", { max: 255 }),
    optionalString("color", { max: 16 }),
    body("is_bar").optional({ values: "falsy" }).isBoolean(),
    body("made_on_send").optional({ values: "falsy" }).isBoolean(),
    body("is_default").optional({ values: "falsy" }).isBoolean(),
    body("is_active").optional({ values: "falsy" }).isBoolean(),
    body("sort_order").optional({ values: "falsy" }).isInt({ min: 0, max: 9999 }),
    body("default_prep_seconds").optional({ values: "falsy" }).isInt({ min: 0, max: 86400 }),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  createStation
);
router.get("/:id", ...auth, validate([idParam("id")]), getStation);
router.put(
  "/:id",
  ...auth,
  validate([
    idParam("id"),
    optionalString("name", { max: 120 }),
    optionalString("code", { max: 30 }),
    optionalString("description", { max: 255 }),
    optionalString("color", { max: 16 }),
    body("is_bar").optional({ values: "falsy" }).isBoolean(),
    body("made_on_send").optional({ values: "falsy" }).isBoolean(),
    body("is_default").optional({ values: "falsy" }).isBoolean(),
    body("is_active").optional({ values: "falsy" }).isBoolean(),
    body("sort_order").optional({ values: "falsy" }).isInt({ min: 0, max: 9999 }),
    body("default_prep_seconds").optional({ values: "falsy" }).isInt({ min: 0, max: 86400 }),
  ]),
  updateStation
);
router.delete("/:id", ...auth, validate([idParam("id")]), deleteStation);
router.post("/:id/default", ...auth, validate([idParam("id")]), setDefaultStation);

module.exports = router;
