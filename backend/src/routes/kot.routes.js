const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body, param, idParam, requiredString, optionalString } = require("../utils/validation");
const {
  fireOrder,
  listBatches,
  getBatch,
  updateStatus,
  completeAllOpen,
  markAllServed,
  recallBatch,
  getAnalytics,
  getTally,
  getSettings,
  updateSettings,
} = require("../controllers/kot.controller");

const router = Router();

const auth = [isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([PERMISSIONS.KITCHEN_VIEW, PERMISSIONS.KITCHEN_VIEW])];

router.post(
  "/fire",
  ...auth,
  validate([
    body("order_id").isInt({ min: 1 }).withMessage("must be a positive integer"),
    body("priority").optional({ values: "falsy" }).isIn(["normal", "rush"]),
    body("notes").optional({ values: "falsy" }).isLength({ max: 500 }),
    body("print").optional({ values: "falsy" }).isBoolean(),
    body("client_request_id").optional({ values: "falsy" }).isString().trim().isLength({ max: 191 }),
    body("idempotency_key").optional({ values: "falsy" }).isString().trim().isLength({ max: 191 }),
  ]),
  fireOrder
);

router.get("/analytics", ...auth, getAnalytics);
router.get(
  "/throughput",
  ...auth,
  async (req, res, next) => {
    try {
      const tenantId = req.user.tenant_id;
      const kotService = require("../services/kot.service");
      const data = await kotService.getStationThroughput(tenantId, {
        stationId: req.query.station_id ? Number(req.query.station_id) : undefined,
        from: req.query.from,
        to: req.query.to,
        windowHours: req.query.window_hours ? Number(req.query.window_hours) : undefined,
      });
      return res.status(200).json({ success: true, data });
    } catch (error) {
      console.error("[kot] throughput failed:", error.message);
      return next(error);
    }
  }
);
router.get("/tally", ...auth, getTally);
router.get("/settings", ...auth, getSettings);
router.put(
  "/settings",
  ...auth,
  validate([
    body("station_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("wait_warn_minutes").optional({ values: "falsy" }).isInt({ min: 0, max: 1440 }),
    body("wait_critical_minutes").optional({ values: "falsy" }).isInt({ min: 0, max: 1440 }),
    body("sound_enabled").optional({ values: "falsy" }).isBoolean(),
    body("sound_on_ready").optional({ values: "falsy" }).isBoolean(),
    body("voice_announcements").optional({ values: "falsy" }).isBoolean(),
    body("auto_bump").optional({ values: "falsy" }).isBoolean(),
    body("show_notes").optional({ values: "falsy" }).isBoolean(),
    body("group_by_station").optional({ values: "falsy" }).isBoolean(),
    body("auto_refresh_seconds").optional({ values: "falsy" }).isInt({ min: 0, max: 3600 }),
    body("tally_view").optional({ values: "falsy" }).isBoolean(),
    body("show_prep_estimate").optional({ values: "falsy" }).isBoolean(),
  ]),
  updateSettings
);

router.post("/stations/:stationId/complete-all", ...auth, validate([idParam("stationId")]), completeAllOpen);
router.post("/stations/:stationId/serve-all", ...auth, validate([idParam("stationId")]), markAllServed);

router.get("/", ...auth, listBatches);
router.get("/:id", ...auth, validate([idParam("id")]), getBatch);
router.patch(
  "/:id/status",
  ...auth,
  validate([
    idParam("id"),
    body("status").isIn(["pending", "preparing", "ready", "served", "cancelled", "recalled"]),
    optionalString("reason", { max: 255 }),
  ]),
  updateStatus
);
router.post(
  "/:id/recall",
  ...auth,
  validate([idParam("id"), optionalString("reason", { max: 255 })]),
  recallBatch
);

module.exports = router;
