/**
 * Social publishing — the integrations, the composer and the history.
 *
 *   GET    /api/v1/social/integrations          the connected accounts
 *   POST   /api/v1/social/integrations          connect an account
 *   PATCH  /api/v1/social/integrations/:id      update an account
 *   DELETE /api/v1/social/integrations/:id      disconnect an account
 *   GET    /api/v1/social/posts                 the post history
 *   POST   /api/v1/social/posts                 compose a post
 *   GET    /api/v1/social/posts/:id             read a post
 *   PATCH  /api/v1/social/posts/:id             update a post
 *   DELETE /api/v1/social/posts/:id             delete a post
 *   POST   /api/v1/social/publish               publish the posts that are due
 */

const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  authorize,
  isSubscriptionActive,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const {
  validate,
  body,
  param,
  query,
  requiredString,
  optionalString,
} = require("../utils/validation");
const controller = require("../controllers/social.controller");

const router = Router();

const auth = [
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.CUSTOMERS_UPDATE]),
];

router.get(
  "/integrations",
  ...auth,
  controller.listIntegrations
);

router.post(
  "/integrations",
  ...auth,
  validate([
    body("channel").isIn(["facebook", "instagram"]),
    requiredString("account_id", { max: 191 }),
    optionalString("account_name", { max: 191 }),
    body("access_token").optional({ values: "falsy" }).isString().isLength({ max: 2000 }),
    body("mode").optional().isIn(["sandbox", "live"]),
    body("is_active").optional().isBoolean(),
  ]),
  controller.createIntegration
);

router.patch(
  "/integrations/:id",
  ...auth,
  validate([
    param("id").isInt({ min: 1 }),
    body("channel").optional().isIn(["facebook", "instagram"]),
    body("account_id").optional().isString().isLength({ max: 191 }),
    body("account_name").optional({ values: "falsy" }).isString().isLength({ max: 191 }),
    body("access_token").optional({ values: "falsy" }).isString().isLength({ max: 2000 }),
    body("mode").optional().isIn(["sandbox", "live"]),
    body("is_active").optional().isBoolean(),
  ]),
  controller.updateIntegration
);

router.delete(
  "/integrations/:id",
  ...auth,
  validate([param("id").isInt({ min: 1 })]),
  controller.deleteIntegration
);

router.get(
  "/posts",
  ...auth,
  validate([
    query("status").optional({ values: "falsy" }).isIn(["draft", "scheduled", "publishing", "published", "failed"]),
    query("integration_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("limit").optional({ values: "falsy" }).isInt({ min: 1, max: 200 }),
    query("offset").optional({ values: "falsy" }).isInt({ min: 0 }),
  ]),
  controller.listPosts
);

router.post(
  "/posts",
  ...auth,
  validate([
    requiredString("caption", { max: 5000 }),
    body("integration_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    optionalString("image_path", { max: 500 }),
    optionalString("image_url", { max: 500 }),
    body("scheduled_at").optional({ values: "falsy" }).isISO8601(),
    body("status").optional().isIn(["draft", "scheduled"]),
  ]),
  controller.createPost
);

router.get(
  "/posts/:id",
  ...auth,
  validate([param("id").isInt({ min: 1 })]),
  controller.getPost
);

router.patch(
  "/posts/:id",
  ...auth,
  validate([
    param("id").isInt({ min: 1 }),
    body("caption").optional().isString().isLength({ max: 5000 }),
    body("integration_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    optionalString("image_path", { max: 500 }),
    optionalString("image_url", { max: 500 }),
    body("scheduled_at").optional({ values: "falsy" }).isISO8601(),
  ]),
  controller.updatePost
);

router.delete(
  "/posts/:id",
  ...auth,
  validate([param("id").isInt({ min: 1 })]),
  controller.deletePost
);

router.post(
  "/publish",
  ...auth,
  validate([body("integration_id").optional({ values: "falsy" }).isInt({ min: 1 })]),
  controller.publishDue
);

module.exports = router;
