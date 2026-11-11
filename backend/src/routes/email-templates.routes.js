/**
 * E-mail templates + the per tenant SMTP settings.
 *
 *   GET    /api/v1/email-templates             the catalogue of the templates
 *   POST   /api/v1/email-templates             create a template
 *   GET    /api/v1/email-templates/settings    the SMTP settings (masked)
 *   PUT    /api/v1/email-templates/settings    store the SMTP settings
 *   DELETE /api/v1/email-templates/settings    delete the SMTP settings
 *   POST   /api/v1/email-templates/settings/test  send a test e-mail
 *   POST   /api/v1/email-templates/send        send an e-mail through a template
 *   GET    /api/v1/email-templates/:id         read a template
 *   PATCH  /api/v1/email-templates/:id         update a template
 *   DELETE /api/v1/email-templates/:id         delete a template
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
  requiredString,
  optionalString,
} = require("../utils/validation");
const controller = require("../controllers/email_template.controller");

const router = Router();

const auth = [
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_VIEW]),
];

router.get(
  "/",
  ...auth,
  controller.listTemplates
);

router.post(
  "/",
  ...auth,
  validate([
    requiredString("template_key", { max: 96 }),
    requiredString("subject", { max: 255 }),
    body("name").optional().isString().isLength({ max: 150 }),
    body("body").isString().isLength({ min: 1, max: 20000 }),
    body("is_active").optional().isBoolean(),
  ]),
  controller.createTemplate
);

router.get(
  "/settings",
  ...auth,
  controller.getSettings
);

router.put(
  "/settings",
  ...auth,
  validate([
    requiredString("host", { max: 255 }),
    body("port").optional().isInt({ min: 1, max: 65535 }),
    body("username").optional({ values: "falsy" }).isString().isLength({ max: 255 }),
    body("password").optional({ values: "falsy" }).isString().isLength({ max: 255 }),
    body("from_name").optional({ values: "falsy" }).isString().isLength({ max: 150 }),
    body("from_email").optional({ values: "falsy" }).isString().isLength({ max: 255 }),
    body("use_tls").optional().isBoolean(),
    body("use_ssl").optional().isBoolean(),
    body("is_active").optional().isBoolean(),
  ]),
  controller.saveSettings
);

router.delete(
  "/settings",
  ...auth,
  validate([body("confirm").optional({ values: "falsy" }).isBoolean()]),
  controller.deleteSettings
);

router.post(
  "/settings/test",
  ...auth,
  validate([
    requiredString("to", { max: 255 }),
    optionalString("subject", { max: 255 }),
    body("body").optional().isString().isLength({ max: 20000 }),
  ]),
  controller.sendTest
);

router.post(
  "/send",
  ...auth,
  validate([
    requiredString("to", { max: 255 }),
    body("template_key").optional({ values: "falsy" }).isString().isLength({ max: 96 }),
    body("vars").optional().isObject(),
  ]),
  controller.send
);

router.get(
  "/:id",
  ...auth,
  validate([param("id").isInt({ min: 1 })]),
  controller.getTemplate
);

router.patch(
  "/:id",
  ...auth,
  validate([
    param("id").isInt({ min: 1 }),
    body("template_key").optional().isString().isLength({ max: 96 }),
    body("name").optional().isString().isLength({ max: 150 }),
    body("subject").optional().isString().isLength({ max: 255 }),
    body("body").optional().isString().isLength({ min: 1, max: 20000 }),
    body("is_active").optional().isBoolean(),
  ]),
  controller.updateTemplate
);

router.delete(
  "/:id",
  ...auth,
  validate([param("id").isInt({ min: 1 })]),
  controller.deleteTemplate
);

module.exports = router;
