/**
 * Import routes — the generic import engine.
 *
 * Mounted at `/api/v1/imports`.
 */

const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body, param, query } = require("../utils/validation");
const controller = require("../controllers/import.controller");

const router = Router();

/** The guard chain of every route of this area. */
const guard = [isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([PERMISSIONS.SETTINGS_VIEW])];

router.get("/entities", ...guard, controller.listEntities);

router.get(
  "/entities/:entity",
  ...guard,
  validate([param("entity").isString().trim().isLength({ min: 1, max: 64 })]),
  controller.getEntity
);

router.get(
  "/entities/:entity/template",
  ...guard,
  validate([param("entity").isString().trim().isLength({ min: 1, max: 64 })]),
  controller.getTemplate
);

router.post(
  "/entities/:entity/auto-map",
  ...guard,
  validate([
    param("entity").isString().trim().isLength({ min: 1, max: 64 }),
    body("headers").isArray().withMessage("must be an array of headers"),
  ]),
  controller.autoMap
);

router.post(
  "/preview",
  ...guard,
  validate([
    body("entity").isString().trim().isLength({ min: 1, max: 64 }),
    body("mapping").optional().isObject(),
  ]),
  controller.preview
);

router.post(
  "/run",
  ...guard,
  validate([
    body("entity").isString().trim().isLength({ min: 1, max: 64 }),
    body("mode").optional().isIn(["create", "update", "upsert"]),
    body("mapping").optional().isObject(),
  ]),
  controller.run
);

router.post(
  "/jobs",
  ...guard,
  validate([
    body("entity").isString().trim().isLength({ min: 1, max: 64 }),
    body("mode").optional().isIn(["create", "update", "upsert"]),
    body("mapping").optional().isObject(),
  ]),
  controller.createJob
);

router.get(
  "/jobs",
  ...guard,
  validate([
    query("limit").optional({ values: "falsy" }).isInt({ min: 1, max: 200 }),
    query("offset").optional({ values: "falsy" }).isInt({ min: 0 }),
    query("status").optional({ values: "falsy" }).isIn(["pending", "running", "succeeded", "failed", "cancelled"]),
  ]),
  controller.listJobs
);

router.get(
  "/jobs/:id",
  ...guard,
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.getJob
);

router.post(
  "/jobs/:id/run",
  ...guard,
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.runJob
);

module.exports = router;
