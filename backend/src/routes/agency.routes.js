const { Router } = require("express");

const { isLoggedIn, isAuthenticated, isSuperAdmin } = require("../middlewares/auth.middleware");
const { validate, body, param, query } = require("../utils/validation");
const controller = require("../controllers/agency.controller");

const router = Router();

/* -------------------------------------------------------------------------- */
/* Platform console (declared first: the static prefix wins)                    */
/* -------------------------------------------------------------------------- */

router.get(
  "/platform/mrr",
  isLoggedIn,
  isAuthenticated,
  isSuperAdmin,
  controller.getRevenueMetrics
);

router.get(
  "/platform/tenants/:id",
  isLoggedIn,
  isAuthenticated,
  isSuperAdmin,
  validate([param("id").isInt({ min: 1 }).withMessage("must be a tenant id")]),
  controller.getTenantLifecycle
);

router.post(
  "/platform/tenants/:id/lock",
  isLoggedIn,
  isAuthenticated,
  isSuperAdmin,
  validate([
    param("id").isInt({ min: 1 }).withMessage("must be a tenant id"),
    body("reason").optional({ values: "falsy" }).isString().trim().isLength({ max: 255 }),
  ]),
  controller.lockTenant
);

router.post(
  "/platform/tenants/:id/unlock",
  isLoggedIn,
  isAuthenticated,
  isSuperAdmin,
  validate([param("id").isInt({ min: 1 }).withMessage("must be a tenant id")]),
  controller.unlockTenant
);

router.post(
  "/platform/trials/enforce",
  isLoggedIn,
  isAuthenticated,
  isSuperAdmin,
  validate([body("dryRun").optional({ values: "falsy" }).isBoolean()]),
  controller.enforceTrials
);

/* -------------------------------------------------------------------------- */
/* Agents                                                                        */
/* -------------------------------------------------------------------------- */

router.get(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSuperAdmin,
  validate([
    query("status").optional({ values: "falsy" }).isIn(["active", "inactive"]),
    query("limit").optional({ values: "falsy" }).isInt({ min: 1, max: 200 }),
    query("offset").optional({ values: "falsy" }).isInt({ min: 0 }),
  ]),
  controller.listAgents
);

router.post(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSuperAdmin,
  validate([
    body("name").isString().trim().isLength({ min: 2, max: 150 }),
    body("email").isString().trim().isEmail(),
    body("commissionPercent").optional({ values: "falsy" }).isFloat({ min: 0, max: 100 }),
  ]),
  controller.createAgent
);

router.get(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSuperAdmin,
  validate([param("id").isInt({ min: 1 }).withMessage("must be an agent id")]),
  controller.getAgent
);

router.put(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSuperAdmin,
  validate([
    param("id").isInt({ min: 1 }).withMessage("must be an agent id"),
    body("name").optional({ values: "falsy" }).isString().trim().isLength({ min: 2, max: 150 }),
    body("email").optional({ values: "falsy" }).isEmail(),
    body("status").optional({ values: "falsy" }).isIn(["active", "inactive"]),
    body("commissionPercent").optional({ values: "falsy" }).isFloat({ min: 0, max: 100 }),
  ]),
  controller.updateAgent
);

router.post(
  "/:id/tenants",
  isLoggedIn,
  isAuthenticated,
  isSuperAdmin,
  validate([
    param("id").isInt({ min: 1 }).withMessage("must be an agent id"),
    body("tenantIds").isArray({ min: 1 }),
  ]),
  controller.assignTenants
);

router.delete(
  "/:id/tenants/:tenantId",
  isLoggedIn,
  isAuthenticated,
  isSuperAdmin,
  validate([
    param("id").isInt({ min: 1 }).withMessage("must be an agent id"),
    param("tenantId").isInt({ min: 1 }).withMessage("must be a tenant id"),
  ]),
  controller.unassignTenant
);

router.get(
  "/:id/dashboard",
  isLoggedIn,
  isAuthenticated,
  isSuperAdmin,
  validate([param("id").isInt({ min: 1 }).withMessage("must be an agent id")]),
  controller.getAgentDashboard
);

module.exports = router;
