const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { SCOPES } = require("../config/user.config");
const { validate, body, idParam, requiredString, optionalString, bool } = require("../utils/validation");
const {
  listTemplates,
  getTemplate,
  createTemplate,
  updateTemplate,
  deleteTemplate,
  renderTemplate,
  printTemplate,
} = require("../controllers/label.controller");

const router = Router();

const auth = [isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([SCOPES.KITCHEN, SCOPES.SETTINGS, SCOPES.INVENTORY])];

router.get("/", ...auth, listTemplates);
router.post(
  "/",
  ...auth,
  validate([
    requiredString("name", { max: 150 }),
    body("paper_width_mm").optional({ values: "falsy" }).isInt({ min: 10, max: 200 }),
    body("paper_height_mm").optional({ values: "falsy" }).isInt({ min: 10, max: 300 }),
    body("dpi").optional({ values: "falsy" }).isInt({ min: 100, max: 600 }),
    body("layout").optional().isArray({ max: 50 }),
    bool("is_default").optional(),
    bool("is_active").optional(),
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
    body("paper_width_mm").optional({ values: "falsy" }).isInt({ min: 10, max: 200 }),
    body("paper_height_mm").optional({ values: "falsy" }).isInt({ min: 10, max: 300 }),
    body("dpi").optional({ values: "falsy" }).isInt({ min: 100, max: 600 }),
    body("layout").optional().isArray({ max: 50 }),
    bool("is_default").optional(),
    bool("is_active").optional(),
    body("printer_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  updateTemplate
);
router.delete("/:id", ...auth, validate([idParam("id")]), deleteTemplate);
router.post("/:id/render", ...auth, validate([idParam("id")]), renderTemplate);
router.post("/:id/print", ...auth, validate([idParam("id")]), printTemplate);

module.exports = router;
