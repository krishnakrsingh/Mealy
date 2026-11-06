const {
  getPaymentMethodsDB,
  getPaymentMethodDB,
  savePaymentMethodDB,
  deletePaymentMethodDB,
  getGatewayCredentialsMetaDB,
  saveGatewayCredentialsDB,
  deleteGatewayCredentialsDB,
  getPaymentsDB,
  getInvoicePaymentsDB,
  getPaymentDB,
  createPaymentDB,
  updatePaymentStatusDB,
  processWebhookEventDB,
  getPaymentSummaryDB,
  resolveProvider,
} = require("../services/payment.service");
const { getProvider, PAYMENT_STATUS } = require("../services/payment_provider.service");
const { AppError } = require("../utils/errors");

/* -------------------------------------------------------------------------- */
/* Payment methods                                                             */
/* -------------------------------------------------------------------------- */

exports.getPaymentMethods = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getPaymentMethodsDB(tenantId, req.query.include_inactive === "1");
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.createPaymentMethod = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = await savePaymentMethodDB(tenantId, req.body);
    const data = await getPaymentMethodDB(tenantId, id);
    return res.status(201).json({ success: true, id, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.updatePaymentMethod = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = await savePaymentMethodDB(tenantId, { ...req.body, id: req.params.id });
    const data = await getPaymentMethodDB(tenantId, id);
    return res.status(200).json({ success: true, id, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.deletePaymentMethod = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    await deletePaymentMethodDB(tenantId, req.params.id);
    return res.status(200).json({ success: true });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/* -------------------------------------------------------------------------- */
/* Gateway credentials (BYOK) — the secrets never leave the server              */
/* -------------------------------------------------------------------------- */

exports.getGatewayCredentials = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getGatewayCredentialsMetaDB(tenantId);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.saveGatewayCredentials = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const { gateway, credentials = {}, mode = "sandbox" } = req.body || {};
    const id = await saveGatewayCredentialsDB(tenantId, gateway, credentials, mode);
    const data = await getGatewayCredentialsMetaDB(tenantId);
    return res.status(200).json({ success: true, id, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.deleteGatewayCredentials = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    await deleteGatewayCredentialsDB(tenantId, req.params.gateway);
    return res.status(200).json({ success: true });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/* -------------------------------------------------------------------------- */
/* Payments                                                                     */
/* -------------------------------------------------------------------------- */

exports.getPayments = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getPaymentsDB(tenantId, {
      invoice_id: req.query.invoice_id ? Number(req.query.invoice_id) : null,
      order_id: req.query.order_id ? Number(req.query.order_id) : null,
      status: req.query.status || null,
      method_type: req.query.method_type || null,
      from: req.query.from || null,
      to: req.query.to || null,
      limit: req.query.limit,
      offset: req.query.offset,
    });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.getInvoicePayments = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getInvoicePaymentsDB(tenantId, Number(req.params.invoiceId));
    const paid = data
      .filter((p) => ["captured", "settled", "authorized"].includes(p.status))
      .reduce((acc, p) => acc + Math.round(Number(p.amount || 0) * 100), 0);
    return res.status(200).json({
      success: true,
      data,
      paid_minor: paid,
      settled_minor: data
        .filter((p) => p.status === PAYMENT_STATUS.SETTLED)
        .reduce((acc, p) => acc + Math.round(Number(p.amount || 0) * 100), 0),
    });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.getPayment = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getPaymentDB(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Record a payment. Idempotent through the `Idempotency-Key` header or the
 * `client_request_id` body field.
 */
exports.createPayment = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const idempotencyKey =
      req.get("Idempotency-Key") || req.body?.client_request_id || req.body?.idempotency_key || null;

    const result = await createPaymentDB(tenantId, {
      invoice_id: req.body?.invoice_id ? Number(req.body.invoice_id) : null,
      order_id: req.body?.order_id ? Number(req.body.order_id) : null,
      payment_method_id: req.body?.payment_method_id
        ? Number(req.body.payment_method_id)
        : null,
      amount_minor: req.body?.amount_minor ?? 0,
      tip_minor: req.body?.tip_minor ?? 0,
      change_minor: req.body?.change_minor ?? 0,
      status: req.body?.status || null,
      currency: req.body?.currency || "INR",
      idempotency_key: idempotencyKey,
      gateway_payment_id: req.body?.gateway_payment_id || null,
      gateway_order_id: req.body?.gateway_order_id || null,
      gateway_signature: req.body?.gateway_signature || null,
      username,
    });

    return res.status(result.idempotent ? 200 : 201).json({
      success: true,
      idempotent: result.idempotent,
      data: result.payment,
    });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Create a gateway order (UPI / card / netbanking checkout).
 */
exports.createGatewayOrder = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const { payment_method_id, amount_minor, invoice_id = null, receipt = null } = req.body || {};

    const paymentMethod = await getPaymentMethodDB(tenantId, Number(payment_method_id));
    const provider = await resolveProvider(tenantId, paymentMethod);

    const order = await provider.createOrder({
      amountMinor: Number(amount_minor) || 0,
      currency: req.body?.currency || "INR",
      receipt,
      notes: { invoice_id: invoice_id ? String(invoice_id) : null, tenant_id: String(tenantId) },
    });

    return res.status(201).json({
      success: true,
      data: {
        gateway: paymentMethod.gateway || "sandbox",
        mode: provider.mode,
        sandbox: provider.mode === "sandbox",
        ...order,
      },
    });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Verify the signature the browser returns after a checkout and move the
 * payment to `authorized` / `captured`.
 */
exports.verifyGatewayPayment = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const {
      payment_method_id,
      gateway_order_id,
      gateway_payment_id,
      signature,
      amount_minor = 0,
      tip_minor = 0,
      invoice_id = null,
      order_id = null,
    } = req.body || {};

    const paymentMethod = await getPaymentMethodDB(tenantId, Number(payment_method_id));
    const provider = await resolveProvider(tenantId, paymentMethod);

    const valid = provider.verifyPaymentSignature({
      orderId: gateway_order_id,
      paymentId: gateway_payment_id,
      signature,
    });

    if (!valid) {
      throw AppError.badRequest("INVALID_GATEWAY_SIGNATURE", "The gateway signature is not valid");
    }

    const { payment } = await createPaymentDB(tenantId, {
      invoice_id: invoice_id ? Number(invoice_id) : null,
      order_id: order_id ? Number(order_id) : null,
      payment_method_id: Number(payment_method_id),
      amount_minor: Number(amount_minor) || 0,
      tip_minor: Number(tip_minor) || 0,
      status: PAYMENT_STATUS.CAPTURED,
      gateway_payment_id,
      gateway_order_id,
      gateway_signature: signature,
      idempotency_key:
        req.get("Idempotency-Key") || req.body?.client_request_id || null,
      username: req.user.username,
    });

    return res.status(200).json({ success: true, data: payment });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Gateway webhook. The signature and the timestamp freshness are checked and
 * the processing is idempotent.
 */
exports.gatewayWebhook = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const gateway = String(req.params.gateway || "").toLowerCase();
    const signature = req.get("x-razorpay-signature") || req.get("x-webhook-signature");
    const timestamp = req.get("x-razorpay-event-timestamp") || req.get("x-webhook-timestamp");

    const rawBody =
      typeof req.body === "string" ? req.body : JSON.stringify(req.body ?? {});

    const valid = await processWebhookSignature(tenantId, gateway, rawBody, signature, timestamp);
    if (!valid) {
      throw AppError.unauthorized("INVALID_WEBHOOK_SIGNATURE", "The webhook signature is not valid");
    }

    const provider = getProvider(gateway, { mode: "sandbox" });
    const event = provider.parseWebhook(req.body ?? {});
    const eventId =
      req.get("x-razorpay-event-id") || `${gateway}:${event.gatewayPaymentId || "unknown"}`;

    const outcome = await processWebhookEventDB(tenantId, gateway, { ...event, eventId }, req.body);

    return res.status(200).json({ success: true, data: outcome });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

async function processWebhookSignature(tenantId, gateway, rawBody, signature, timestamp) {
  const { verifyWebhookSignature } = require("../services/payment.service");
  return verifyWebhookSignature(tenantId, gateway, rawBody, signature, timestamp);
}

exports.getPaymentSummary = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getPaymentSummaryDB(tenantId, {
      from: req.query.from || null,
      to: req.query.to || null,
    });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};
