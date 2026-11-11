/**
 * File manager routes — the tenant scoped attachment store.
 *
 * Mounted at `/api/v1/files`.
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
const controller = require("../controllers/file.controller");

const router = Router();

/** The guard chain of every route of this area. */
const guard = [isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([PERMISSIONS.SETTINGS_VIEW])];

router.get(
  "/",
  ...guard,
  validate([
    query("folder").optional({ values: "falsy" }).isString().trim().isLength({ max: 255 }),
    query("search").optional({ values: "falsy" }).isString().trim().isLength({ max: 200 }),
    query("tag").optional({ values: "falsy" }).isString().trim().isLength({ max: 64 }),
    query("starred").optional({ values: "falsy" }).isIn(["true", "false", "0", "1"]),
    query("includeDeleted").optional({ values: "falsy" }).isIn(["true", "false", "0", "1"]),
    query("page").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("perPage").optional({ values: "falsy" }).isInt({ min: 1, max: 200 }),
  ]),
  controller.list
);

router.get("/folders", ...guard, controller.folders);

router.get("/usage", ...guard, controller.usage);

router.post(
  "/",
  ...guard,
  validate([
    body("folder").optional({ values: "falsy" }).isString().trim().isLength({ max: 255 }),
    body("name").optional({ values: "falsy" }).isString().trim().isLength({ min: 1, max: 255 }),
    body("tags").optional({ values: "falsy" }).isString().trim().isLength({ max: 500 }),
  ]),
  controller.upload
);

router.post(
  "/bulk",
  ...guard,
  validate([
    body("action").isIn(["star", "unstar", "delete", "restore", "purge", "move", "tag", "untag"]),
    body("ids").isArray().withMessage("must be an array of file ids"),
    body("folder").optional({ values: "falsy" }).isString().trim().isLength({ max: 255 }),
    body("tag").optional({ values: "falsy" }).isString().trim().isLength({ max: 64 }),
  ]),
  controller.bulk
);

router.get(
  "/:id",
  ...guard,
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.get
);

router.get(
  "/:id/download",
  ...guard,
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.download
);

router.get(
  "/:id/preview",
  ...guard,
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.preview
);

router.get(
  "/:id/versions",
  ...guard,
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.versions
);

router.patch(
  "/:id/star",
  ...guard,
  validate([
    param("id").isInt({ min: 1 }).withMessage("must be a positive integer"),
    body("starred").optional().isBoolean(),
  ]),
  controller.star
);

router.patch(
  "/:id/tags",
  ...guard,
  validate([
    param("id").isInt({ min: 1 }).withMessage("must be a positive integer"),
    body("tags").isArray().withMessage("must be an array of tags"),
  ]),
  controller.tags
);

router.patch(
  "/:id/move",
  ...guard,
  validate([
    param("id").isInt({ min: 1 }).withMessage("must be a positive integer"),
    body("folder").optional({ values: "falsy" }).isString().trim().isLength({ max: 255 }),
  ]),
  controller.move
);

router.patch(
  "/:id/rename",
  ...guard,
  validate([
    param("id").isInt({ min: 1 }).withMessage("must be a positive integer"),
    body("name").isString().trim().isLength({ min: 1, max: 255 }),
  ]),
  controller.rename
);

router.post(
  "/:id/restore",
  ...guard,
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.restore
);

router.delete(
  "/:id",
  ...guard,
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.remove
);

router.delete(
  "/:id/purge",
  ...guard,
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.purge
);

module.exports = router;
