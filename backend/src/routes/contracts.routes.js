const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  authorize,
  isSubscriptionActive,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, idParam, param, body } = require("../utils/validation");
const controller = require("../controllers/contract.controller");

const router = Router();

const auth = [isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([PERMISSIONS.SETTINGS_VIEW])];

/* templates (declared before /:id so "templates" is never eaten as an id) */
router.get("/templates", ...auth, controller.listTemplates);
router.get("/templates/presets", ...auth, controller.getPresets);
router.post(
  "/templates/presets/install",
  ...auth,
  validate([body("country").optional({ values: "falsy" }).isString().trim().isLength({ min: 2, max: 2 })]),
  controller.installPreset
);
router.get("/templates/:id", ...auth, validate([param("id").isInt({ min: 1 })]), controller.getTemplate);
router.put("/templates/:id", ...auth, validate([param("id").isInt({ min: 1 })]), controller.saveTemplate);
router.post(
  "/templates",
  ...auth,
  validate([
    body("id").optional({ values: "null" }).isInt({ min: 1 }),
    body("country").optional({ values: "falsy" }).isString().trim().isLength({ max: 8 }),
    body("name").exists().isString().trim().isLength({ min: 1, max: 255 }),
    body("body").exists().isString().isLength({ min: 1, max: 100000 }),
    body("is_default").optional().isIn([0, 1, true, false, "0", "1"]),
  ]),
  controller.saveTemplate
);
router.delete("/templates/:id", ...auth, validate([param("id").isInt({ min: 1 })]), controller.deleteTemplate);

router.get("/", ...auth, controller.listContracts);
router.post(
  "/",
  ...auth,
  validate([
    body("employee_id").exists().isInt({ min: 1 }),
    body("kind").optional({ values: "falsy" }).isString().trim().isLength({ max: 64 }),
    body("status").optional({ values: "falsy" }).isString().trim().isLength({ max: 32 }),
    body("payment_structure").optional({ values: "falsy" }).isString().trim().isLength({ max: 64 }),
    body("salary").optional().isFloat({ min: 0 }),
    body("start_date").optional({ values: "falsy" }).isISO8601(),
    body("end_date").optional({ values: "falsy" }).isISO8601(),
    body("notes").optional({ values: "falsy" }).isString().isLength({ max: 5000 }),
  ]),
  controller.createContract
);
router.get("/:id", ...auth, validate([idParam("id")]), controller.getContract);
router.put("/:id", ...auth, validate([idParam("id")]), controller.updateContract);
router.get(
  "/:id/print",
  ...auth,
  validate([idParam("id"), param("id").isInt({ min: 1 })]),
  controller.printContract
);

router.post("/:id/documents", ...auth, validate([idParam("id")]), controller.uploadDocument);
router.get(
  "/:id/documents/:docId/download",
  ...auth,
  validate([idParam("id"), param("docId").isInt({ min: 1 })]),
  controller.downloadDocument
);

module.exports = router;

