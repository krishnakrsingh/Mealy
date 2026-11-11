const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body, idParam, requiredString, optionalString } = require("../utils/validation");
const {
  listTemplates,
  getTemplate,
  createTemplate,
  updateTemplate,
  deleteTemplate,
  setDefaultTemplate,
  renderTemplate,
} = require("../controllers/print_template.controller");

const router = Router();

const auth = [isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([PERMISSIONS.SETTINGS_VIEW])];

router.get("/", ...auth, listTemplates);
router.post(
  "/",
  ...auth,
  validate([
    body("document_type").isIn([
      "receipt",
      "kot",
      "bill",
      "invoice",
      "refund",
      "void",
      "delivery",
      "shift_z",
      "label",
    ]),
    requiredString("name", { max: 150 }),
    body("template_format").optional({ values: "falsy" }).isIn(["text", "html", "json"]),
    body("is_default").optional({ values: "falsy" }).isBoolean(),
    body("is_active").optional({ values: "falsy" }).isBoolean(),
    body("paper_size").optional({ values: "falsy" }).isInt({ min: 58, max: 80 }),
    body("copies").optional({ values: "falsy" }).isInt({ min: 1, max: 10 }),
    body("printer_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  createTemplate
);
router.get("/:id", ...auth, validate([idParam("id")]), getTemplate);
router.put(
  "/:id",
  ...auth,
  validate([
    idParam("id"),
    optionalString("name", { max: 150 }),
    body("template_format").optional({ values: "falsy" }).isIn(["text", "html", "json"]),
    body("is_default").optional({ values: "falsy" }).isBoolean(),
    body("is_active").optional({ values: "falsy" }).isBoolean(),
    body("paper_size").optional({ values: "falsy" }).isInt({ min: 58, max: 80 }),
    body("copies").optional({ values: "falsy" }).isInt({ min: 1, max: 10 }),
    body("printer_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  updateTemplate
);
router.delete("/:id", ...auth, validate([idParam("id")]), deleteTemplate);
router.post("/:id/default", ...auth, validate([idParam("id")]), setDefaultTemplate);
router.post("/:id/render", ...auth, validate([idParam("id")]), renderTemplate);

module.exports = router;
