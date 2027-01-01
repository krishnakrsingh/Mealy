/**
 * AI feature routes.
 *
 * Mounted at `/api/v1/ai` by the route registry.
 *
 * Every route is authenticated, subscription-checked and scope-checked.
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
const controller = require("../controllers/ai.controller");

const router = Router();

/** The guards every AI route carries. */
const guards = [isLoggedIn, isAuthenticated, isSubscriptionActive];

/* -------------------------------------------------------------------------- */
/* Status and health                                                           */
/* -------------------------------------------------------------------------- */

router.get(
  "/status",
  ...guards,
  authorize([PERMISSIONS.REPORTS_VIEW]),
  controller.getStatus
);

router.get(
  "/health",
  ...guards,
  authorize([PERMISSIONS.REPORTS_VIEW]),
  controller.getHealth
);

router.get(
  "/tools",
  ...guards,
  authorize([PERMISSIONS.REPORTS_VIEW]),
  controller.listTools
);

/* -------------------------------------------------------------------------- */
/* The assistant                                                               */
/* -------------------------------------------------------------------------- */

router.post(
  "/assistant/chat",
  ...guards,
  // RBAC-READ-ONLY-POST: queries AI read-only tool registry
  authorize([PERMISSIONS.REPORTS_VIEW]),
  validate([
    body("question").isString().trim().isLength({ min: 1, max: 2000 }),
    body("conversation_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.chat
);

router.get(
  "/assistant/conversations",
  ...guards,
  authorize([PERMISSIONS.REPORTS_VIEW]),
  validate([query("limit").optional({ values: "falsy" }).isInt({ min: 1, max: 100 })]),
  controller.listConversations
);

router.get(
  "/assistant/conversations/:id",
  ...guards,
  authorize([PERMISSIONS.REPORTS_VIEW]),
  validate([param("id").isInt({ min: 1 })]),
  controller.getConversation
);

router.delete(
  "/assistant/conversations/:id",
  ...guards,
  authorize([PERMISSIONS.SETTINGS_GENERAL, PERMISSIONS.REPORTS_EXPORT]),
  validate([param("id").isInt({ min: 1 })]),
  controller.deleteConversation
);

/* -------------------------------------------------------------------------- */
/* The natural language report                                                 */
/* -------------------------------------------------------------------------- */

router.post(
  "/report",
  ...guards,
  // RBAC-READ-ONLY-POST: generates read-only analytical report
  authorize([PERMISSIONS.REPORTS_VIEW]),
  validate([
    body("question").isString().trim().isLength({ min: 1, max: 2000 }),
    body("type").optional({ values: "falsy" }).isString().isLength({ max: 32 }),
    body("from").optional({ values: "falsy" }).isISO8601(),
    body("to").optional({ values: "falsy" }).isISO8601(),
  ]),
  controller.report
);

/* -------------------------------------------------------------------------- */
/* The imports                                                                 */
/* -------------------------------------------------------------------------- */

router.post(
  "/import/menu-photo",
  ...guards,
  authorize([PERMISSIONS.SETTINGS_STORE]),
  validate([
    body("mime_type").optional({ values: "falsy" }).isString().isLength({ max: 120 }),
    body("filename").optional({ values: "falsy" }).isString().isLength({ max: 255 }),
    body("image_base64").optional({ values: "falsy" }).isString().isLength({ max: 20000000 }),
  ]),
  controller.importMenuPhoto
);

router.post(
  "/import/recipe-photo",
  ...guards,
  authorize([PERMISSIONS.INVENTORY_RECIPES_MANAGE]),
  validate([
    body("mime_type").optional({ values: "falsy" }).isString().isLength({ max: 120 }),
    body("filename").optional({ values: "falsy" }).isString().isLength({ max: 255 }),
    body("image_base64").optional({ values: "falsy" }).isString().isLength({ max: 20000000 }),
  ]),
  controller.importRecipePhoto
);

router.post(
  "/import/columns",
  ...guards,
  // RBAC-READ-ONLY-POST: suggests column mapping without writing records
  authorize([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.SETTINGS_STORE]),
  validate([
    body("headers").isArray({ min: 1, max: 100 }),
    body("kind").optional({ values: "falsy" }).isIn(["menu", "recipe"]),
  ]),
  controller.suggestColumns
);

router.post(
  "/import/pipeline",
  ...guards,
  authorize([PERMISSIONS.SETTINGS_STORE]),
  validate([
    body("kind").optional({ values: "falsy" }).isIn(["menu", "recipe"]),
    body("source_kind").optional({ values: "falsy" }).isIn(["csv", "excel", "pdf", "image", "text", "clipboard"]),
  ]),
  controller.runImportPipeline
);

router.get(
  "/import/staged",
  ...guards,
  authorize([PERMISSIONS.SETTINGS_VIEW]),
  validate([query("limit").optional({ values: "falsy" }).isInt({ min: 1, max: 100 })]),
  controller.listStaged
);

router.post(
  "/import/commit",
  ...guards,
  authorize([PERMISSIONS.SETTINGS_STORE]),
  validate([
    body("records").isArray({ min: 1, max: 2000 }),
    body("kind").optional({ values: "falsy" }).isIn(["menu", "recipe"]),
    body("staged_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.commitImport
);

/* -------------------------------------------------------------------------- */
/* The warnings                                                                */
/* -------------------------------------------------------------------------- */

router.get(
  "/warnings",
  ...guards,
  authorize([PERMISSIONS.REPORTS_VIEW]),
  validate([
    query("acknowledged").optional({ values: "falsy" }).isIn(["0", "1"]),
    query("severity").optional({ values: "falsy" }).isIn(["info", "warning", "critical"]),
    query("rule_code").optional({ values: "falsy" }).isString().isLength({ max: 64 }),
    query("limit").optional({ values: "falsy" }).isInt({ min: 1, max: 200 }),
    query("offset").optional({ values: "falsy" }).isInt({ min: 0 }),
  ]),
  controller.listWarnings
);

router.post(
  "/warnings/evaluate",
  ...guards,
  authorize([PERMISSIONS.REPORTS_FINANCE, PERMISSIONS.SETTINGS_GENERAL]),
  validate([body("event").optional({ values: "falsy" }).isString().isLength({ max: 64 })]),
  controller.evaluateWarnings
);

router.post(
  "/warnings/:id/acknowledge",
  ...guards,
  authorize([PERMISSIONS.REPORTS_FINANCE, PERMISSIONS.SETTINGS_GENERAL]),
  validate([param("id").isInt({ min: 1 })]),
  controller.acknowledgeWarning
);

/* -------------------------------------------------------------------------- */
/* The anomalies                                                               */
/* -------------------------------------------------------------------------- */

router.get(
  "/anomalies",
  ...guards,
  authorize([PERMISSIONS.REPORTS_VIEW]),
  validate([
    query("type").optional({ values: "falsy" }).isString().isLength({ max: 64 }),
    query("severity").optional({ values: "falsy" }).isIn(["info", "warning", "critical"]),
    query("limit").optional({ values: "falsy" }).isInt({ min: 1, max: 200 }),
    query("offset").optional({ values: "falsy" }).isInt({ min: 0 }),
  ]),
  controller.listAnomalies
);

router.post(
  "/anomalies/scan",
  ...guards,
  authorize([PERMISSIONS.REPORTS_FINANCE, PERMISSIONS.SETTINGS_GENERAL]),
  validate([
    body("hours").optional({ values: "falsy" }).isInt({ min: 1, max: 720 }),
    body("notify").optional({ values: "falsy" }).isBoolean(),
  ]),
  controller.scanAnomalies
);

router.post(
  "/anomalies/:id/acknowledge",
  ...guards,
  authorize([PERMISSIONS.REPORTS_FINANCE, PERMISSIONS.SETTINGS_GENERAL]),
  validate([param("id").isInt({ min: 1 })]),
  controller.acknowledgeAnomaly
);

/* -------------------------------------------------------------------------- */
/* The write proposals                                                         */
/* -------------------------------------------------------------------------- */

router.get(
  "/proposals",
  ...guards,
  authorize([PERMISSIONS.SETTINGS_VIEW]),
  validate([
    query("status").optional({ values: "falsy" }).isIn(["pending", "approved", "rejected", "applied", "failed"]),
    query("operation").optional({ values: "falsy" }).isString().isLength({ max: 64 }),
    query("limit").optional({ values: "falsy" }).isInt({ min: 1, max: 200 }),
    query("offset").optional({ values: "falsy" }).isInt({ min: 0 }),
  ]),
  controller.listProposals
);

router.get(
  "/proposals/operations",
  ...guards,
  authorize([PERMISSIONS.SETTINGS_VIEW]),
  controller.listOperations
);

router.post(
  "/proposals",
  ...guards,
  authorize([PERMISSIONS.SETTINGS_GENERAL]),
  validate([
    body("operation").isString().trim().isLength({ min: 1, max: 64 }),
    body("payload").isObject(),
    body("summary").optional({ values: "falsy" }).isString().isLength({ max: 500 }),
  ]),
  controller.createProposal
);

router.post(
  "/proposals/:id/approve",
  ...guards,
  authorize([PERMISSIONS.SETTINGS_GENERAL]),
  validate([param("id").isInt({ min: 1 })]),
  controller.approveProposal
);

router.post(
  "/proposals/:id/reject",
  ...guards,
  authorize([PERMISSIONS.SETTINGS_GENERAL]),
  validate([param("id").isInt({ min: 1 })]),
  controller.rejectProposal
);

/* -------------------------------------------------------------------------- */
/* The usage and the settings                                                  */
/* -------------------------------------------------------------------------- */

router.get(
  "/usage",
  ...guards,
  authorize([PERMISSIONS.SETTINGS_VIEW]),
  validate([query("limit").optional({ values: "falsy" }).isInt({ min: 1, max: 200 })]),
  controller.getUsage
);

router.get(
  "/settings",
  ...guards,
  authorize([PERMISSIONS.SETTINGS_VIEW]),
  controller.getSettings
);

router.put(
  "/settings",
  ...guards,
  authorize([PERMISSIONS.SETTINGS_GENERAL]),
  validate([
    body("is_enabled").optional({ values: "falsy" }).isBoolean(),
    body("daily_call_limit").optional({ values: "falsy" }).isInt({ min: 0, max: 1000000 }),
    body("daily_token_limit").optional({ values: "falsy" }).isInt({ min: 0, max: 1000000000 }),
    body("monthly_call_limit").optional({ values: "falsy" }).isInt({ min: 0, max: 10000000 }),
    body("monthly_token_limit").optional({ values: "falsy" }).isInt({ min: 0, max: 10000000000 }),
    body("default_profile").optional({ values: "falsy" }).isIn(["reporting", "analysis", "forecast", "ocr", "vision"]),
    body("disabled_reason").optional({ values: "falsy" }).isString().isLength({ max: 255 }),
  ]),
  controller.updateSettings
);

module.exports = router;
