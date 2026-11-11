const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  authorize,
  isSubscriptionActive,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, idParam, body } = require("../utils/validation");
const {
  getInvoices,
  getInvoicesInit,
  getInvoiceOrders,
  searchInvoices,
  sendBillWhatsApp,
} = require("../controllers/invoice.controller");

const router = Router();

const guard = [isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([PERMISSIONS.BILLING_VIEW])];

router.get("/search", ...guard, searchInvoices);
router.get("/", ...guard, getInvoices);
router.get("/init", ...guard, getInvoicesInit);

router.post("/orders", ...guard, getInvoiceOrders);

/* Send the bill to the guest over WhatsApp (feature 15.13). */
router.post(
  "/:id/whatsapp",
  ...guard,
  validate([
    idParam("id"),
    body("phone").optional({ values: "falsy" }).isString().trim().isLength({ max: 20 }),
    body("note").optional({ values: "falsy" }).isString().isLength({ max: 200 }),
    body("store_name").optional({ values: "falsy" }).isString().trim().isLength({ max: 120 }),
    body("payment_link").optional({ values: "falsy" }).isString().isLength({ max: 500 }),
  ]),
  sendBillWhatsApp
);

module.exports = router;
