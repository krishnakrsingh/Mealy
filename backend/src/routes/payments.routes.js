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
} = require("../utils/validation");
const paymentController = require("../controllers/payment.controller");
const refundController = require("../controllers/refund.controller");
const tipController = require("../controllers/tip.controller");
const splitController = require("../controllers/split.controller");
const voidController = require("../controllers/void.controller");

const router = Router();

const auth = [isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([PERMISSIONS.POS_ACCESS])];

/* ===================================================================== */
/* Payment methods                                                       */
/* ===================================================================== */

router.get(
  "/methods",
  ...auth,
  validate([query("include_inactive").optional({ values: "falsy" }).isIn(["0", "1"])]),
  paymentController.getPaymentMethods
);

router.post(
  "/methods",
  ...auth,
  validate([
    requiredString("title", { max: 150 }),
    requiredString("code", { max: 50 }),
    body("method_type").optional().isIn([
      "cash",
      "card",
      "upi",
      "netbanking",
      "wallet",
      "gift_card",
      "credit",
      "online",
      "aggregator",
      "other",
    ]),
    body("gateway").optional({ values: "falsy" }).isString(),
    body("gateway_mode").optional().isIn(["sandbox", "live"]),
    body("allow_partial").optional().isBoolean(),
    body("is_refundable").optional().isBoolean(),
    body("is_active").optional().isBoolean(),
  ]),
  paymentController.createPaymentMethod
);

router.patch(
  "/methods/:id",
  ...auth,
  validate([param("id").isInt({ min: 1 })]),
  paymentController.updatePaymentMethod
);

router.delete(
  "/methods/:id",
  ...auth,
  validate([param("id").isInt({ min: 1 })]),
  paymentController.deletePaymentMethod
);

/* ===================================================================== */
/* Gateway credentials (BYOK, encrypted server side)                     */
/* ===================================================================== */

router.get(
  "/gateway-credentials",
  ...auth,
  paymentController.getGatewayCredentials
);

router.put(
  "/gateway-credentials",
  ...auth,
  validate([
    requiredString("gateway", { max: 50 }),
    body("credentials").isObject(),
    body("mode").optional().isIn(["sandbox", "live"]),
  ]),
  paymentController.saveGatewayCredentials
);

router.delete(
  "/gateway-credentials/:gateway",
  ...auth,
  validate([param("gateway").isString()]),
  paymentController.deleteGatewayCredentials
);

/* ===================================================================== */
/* Refunds                                                               */
/* ===================================================================== */

router.get(
  "/refunds",
  ...auth,
  validate([
    query("status")
      .optional({ values: "falsy" })
      .isIn(["requested", "approved", "rejected", "processing", "completed", "failed"]),
    query("payment_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  refundController.getRefunds
);

router.post(
  "/refunds/:paymentId",
  ...auth,
  validate([
    param("paymentId").isInt({ min: 1 }),
    body("amount_minor").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("reason").optional({ values: "falsy" }).isString().isLength({ max: 500 }),
  ]),
  refundController.requestRefund
);

router.get(
  "/refunds/:id",
  ...auth,
  validate([param("id").isInt({ min: 1 })]),
  refundController.getRefund
);

router.post(
  "/refunds/:id/approve",
  ...auth,
  validate([param("id").isInt({ min: 1 })]),
  refundController.approveRefund
);

router.post(
  "/refunds/:id/reject",
  ...auth,
  validate([param("id").isInt({ min: 1 })]),
  refundController.rejectRefund
);

router.post(
  "/refunds/:id/complete",
  ...auth,
  validate([param("id").isInt({ min: 1 })]),
  refundController.completeRefund
);

/* ===================================================================== */
/* Tips                                                                  */
/* ===================================================================== */

router.get(
  "/tips/distributions",
  ...auth,
  validate([query("business_date").optional({ values: "falsy" }).isISO8601()]),
  tipController.getTipDistributions
);

router.post(
  "/tips/distributions",
  ...auth,
  validate([
    body("business_date").isISO8601(),
    body("pool_minor").isInt({ min: 1 }),
    body("allocations").isArray({ min: 1 }),
  ]),
  tipController.createTipDistribution
);

router.post(
  "/tips/distributions/:id/approve",
  ...auth,
  validate([param("id").isInt({ min: 1 })]),
  tipController.approveTipDistribution
);

router.post(
  "/tips/distributions/:id/paid",
  ...auth,
  validate([param("id").isInt({ min: 1 })]),
  tipController.markTipDistributionPaid
);

router.get(
  "/tips/invoice/:invoiceId",
  ...auth,
  validate([param("invoiceId").isInt({ min: 1 })]),
  tipController.getInvoiceTips
);

router.post(
  "/tips/invoice/:invoiceId",
  ...auth,
  validate([
    param("invoiceId").isInt({ min: 1 }),
    body("type").optional().isIn(["percent", "amount", "overpayment"]),
    body("value").optional().isFloat({ min: 0 }),
    body("payment_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("tendered_minor").optional({ values: "falsy" }).isInt({ min: 0 }),
  ]),
  tipController.addTip
);

/* ===================================================================== */
/* Split bills                                                           */
/* ===================================================================== */

router.get(
  "/splits",
  ...auth,
  splitController.listSplitGroups
);

router.post(
  "/splits/preview",
  ...auth,
  validate([
    body("mode").optional().isIn(["amount", "equal", "item", "seat"]),
    body("total_minor").optional().isInt({ min: 0 }),
    body("allocations").optional().isArray(),
    body("lines").optional().isArray(),
    body("invoice_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  splitController.previewSplit
);

router.post(
  "/splits",
  ...auth,
  validate([
    body("invoice_id").isInt({ min: 1 }),
    body("mode").optional().isIn(["amount", "equal", "item", "seat"]),
    body("allocations").optional().isArray(),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("business_date").optional({ values: "falsy" }).isISO8601(),
  ]),
  splitController.splitInvoice
);

router.get(
  "/splits/:groupKey",
  ...auth,
  validate([param("groupKey").isString().isLength({ max: 64 })]),
  splitController.getSplitGroup
);

/* ===================================================================== */
/* Voids                                                                 */
/* ===================================================================== */

router.post(
  "/void/order-item/:orderItemId",
  ...auth,
  validate([
    param("orderItemId").isInt({ min: 1 }),
    body("reason_id").isInt({ min: 1 }),
  ]),
  voidController.voidOrderItem
);

router.post(
  "/void/order/:orderId",
  ...auth,
  validate([
    param("orderId").isInt({ min: 1 }),
    body("reason_id").isInt({ min: 1 }),
  ]),
  voidController.voidOrder
);

/* ===================================================================== */
/* Payments                                                              */
/* ===================================================================== */

router.get(
  "/summary",
  ...auth,
  validate([
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
  ]),
  paymentController.getPaymentSummary
);

router.get(
  "/invoice/:invoiceId",
  ...auth,
  validate([param("invoiceId").isInt({ min: 1 })]),
  paymentController.getInvoicePayments
);

router.get(
  "/",
  ...auth,
  validate([
    query("invoice_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("order_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("status")
      .optional({ values: "falsy" })
      .isIn([
        "pending",
        "initiated",
        "authorized",
        "captured",
        "settled",
        "failed",
        "refunded",
        "partially_refunded",
        "cancelled",
      ]),
    query("method_type").optional({ values: "falsy" }).isString(),
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
  ]),
  paymentController.getPayments
);

router.post(
  "/",
  ...auth,
  validate([
    body("amount_minor").isInt({ min: 1 }),
    body("invoice_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("order_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("payment_method_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("tip_minor").optional().isInt({ min: 0 }),
    body("change_minor").optional().isInt({ min: 0 }),
    body("status")
      .optional()
      .isIn([
        "pending",
        "initiated",
        "authorized",
        "captured",
        "settled",
        "failed",
        "cancelled",
      ]),
  ]),
  paymentController.createPayment
);

router.get(
  "/:id",
  ...auth,
  validate([param("id").isInt({ min: 1 })]),
  paymentController.getPayment
);

/* ===================================================================== */
/* Gateway checkout + webhook                                            */
/* ===================================================================== */

router.post(
  "/gateway/order",
  ...auth,
  validate([
    body("payment_method_id").isInt({ min: 1 }),
    body("amount_minor").isInt({ min: 1 }),
    body("invoice_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  paymentController.createGatewayOrder
);

router.post(
  "/gateway/verify",
  ...auth,
  validate([
    body("payment_method_id").isInt({ min: 1 }),
    body("gateway_order_id").isString(),
    body("gateway_payment_id").isString(),
    body("signature").isString(),
    body("amount_minor").isInt({ min: 1 }),
  ]),
  paymentController.verifyGatewayPayment
);

router.post(
  "/webhook/:gateway",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  validate([param("gateway").isString().isLength({ max: 50 })]),
  paymentController.gatewayWebhook
);

module.exports = router;
