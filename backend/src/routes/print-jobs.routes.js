const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body, idParam, requiredString, optionalString } = require("../utils/validation");
const { requirePermission } = require("../middlewares/permission.middleware");
const {
  agentAuth,
  listJobs,
  getJob,
  createJob,
  printJob,
  retryJob,
  cancelJob,
  browserNext,
  browserComplete,
  listAgents,
  createAgent,
  disableAgent,
  agentNext,
  agentComplete,
  agentHeartbeat,
  reprintJob,
  listReprints,
} = require("../controllers/print_job.controller");

const router = Router();

const auth = [
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.KITCHEN_VIEW, PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.ORDERS_VIEW]),
];

/* ------------------------------------------------------------------ *
 * Print agent contract (token authenticated, no user session).
 * ------------------------------------------------------------------ */
router.get("/agent/next", agentAuth, agentNext);
router.post("/agent/heartbeat", agentAuth, agentHeartbeat);
router.post("/agent/:id/complete", agentAuth, validate([idParam("id")]), agentComplete);

/* Agent administration and job mutation re-queue or cancel physical output
 * and mint/disable agent credentials. A read-only scope must never unlock
 * these, so they require a dedicated management permission. */
const manageAuth = [
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.KITCHEN_PRINT_MANAGE, PERMISSIONS.SETTINGS_PRINTING]),
];

/* ------------------------------------------------------------------ *
 * Browser pickup queue.
 * ------------------------------------------------------------------ */
router.get("/browser/next", ...auth, browserNext);
router.post(
  "/browser/:id/complete",
  ...auth,
  validate([idParam("id"), optionalString("error", { max: 1000 })]),
  browserComplete
);

/* ------------------------------------------------------------------ *
 * Agent administration.
 * ------------------------------------------------------------------ */
router.get("/agents", ...auth, listAgents);
router.post("/agents", ...manageAuth, validate([requiredString("name", { max: 120 })]), createAgent);
router.delete("/agents/:id", ...manageAuth, validate([idParam("id")]), disableAgent);

/* ------------------------------------------------------------------ *
 * Print jobs.
 * ------------------------------------------------------------------ */
router.get("/", ...auth, listJobs);
router.post(
  "/",
  ...manageAuth,
  validate([
    body("order_id").isInt({ min: 1 }).withMessage("must be a positive integer"),
    body("job_type")
      .optional({ values: "falsy" })
      .isIn(["receipt", "bill", "invoice", "refund", "void", "delivery", "shift_z", "label"]),
    body("copies").optional({ values: "falsy" }).isInt({ min: 1, max: 10 }),
  ]),
  createJob
);
router.get("/:id", ...auth, validate([idParam("id")]), getJob);
router.post("/:id/print", ...manageAuth, validate([idParam("id")]), printJob);
router.post("/:id/retry", ...auth, validate([idParam("id")]), retryJob);
router.delete("/:id", ...manageAuth, validate([idParam("id")]), cancelJob);

/* ------------------------------------------------------------------ *
 * Reprint governance (feature 1.19). The permission is separate from the
 * scope: a server may print a receipt but only a supervisor may reprint one.
 * ------------------------------------------------------------------ */
router.get("/:id/reprints", ...auth, validate([idParam("id")]), listReprints);
router.post(
  "/:id/reprint",
  ...auth,
  requirePermission("orders.reprint"),
  validate([
    idParam("id"),
    requiredString("reason", { max: 500 }),
    body("copies").optional({ values: "falsy" }).isInt({ min: 1, max: 5 }),
    body("max_reprints").optional({ values: "falsy" }).isInt({ min: 1, max: 20 }),
  ]),
  reprintJob
);

module.exports = router;
