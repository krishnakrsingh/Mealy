/**
 * Gateway administration.
 *
 * The endpoints manage the per tenant gateway credentials. The secret
 * material is encrypted at rest and is NEVER part of a response: the API only
 * reports which credential fields are configured.
 */

const { AppError } = require("../utils/errors");
const audit = require("../services/audit.service");
const gatewayService = require("../services/gateway_credential.service");

/**
 * The catalogue of the gateways with the status of the tenant.
 */
exports.listGateways = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const gateways = await gatewayService.listGatewaysDB(tenantId);
    return res.status(200).json({ success: true, data: gateways });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * The credentials of the tenant — masked, never the secret material.
 */
exports.listCredentials = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const credentials = await gatewayService.listGatewayCredentialsDB(tenantId);
    return res.status(200).json({ success: true, data: credentials });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Store the credentials of a gateway.
 */
exports.saveCredentials = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const gateway = String(req.params.gateway || "").toLowerCase();
    const { credentials = {}, mode = "sandbox" } = req.body || {};

    const id = await gatewayService.saveGatewayCredentialsDB(tenantId, gateway, credentials, mode);

    await audit.record(
      {
        action: audit.ACTIONS.UPDATE,
        entity: "gateway_credentials",
        entity_id: id,
        summary: `Gateway credentials stored for "${gateway}"`,
        after: { gateway, mode },
      },
      audit.contextFromRequest(req)
    );

    const masked = await gatewayService.listGatewayCredentialsDB(tenantId);
    return res.status(200).json({ success: true, data: masked });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Rotate the credentials of a gateway.
 */
exports.rotateCredentials = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const gateway = String(req.params.gateway || "").toLowerCase();
    const { credentials = {}, mode = "sandbox" } = req.body || {};

    const id = await gatewayService.rotateGatewayCredentialsDB(tenantId, gateway, credentials, mode);

    await audit.record(
      {
        action: audit.ACTIONS.SECURITY,
        entity: "gateway_credentials",
        entity_id: id,
        summary: `Gateway credentials rotated for "${gateway}"`,
        after: { gateway, mode },
      },
      audit.contextFromRequest(req)
    );

    const masked = await gatewayService.listGatewayCredentialsDB(tenantId);
    return res.status(200).json({ success: true, data: masked });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Delete the credentials of a gateway.
 */
exports.deleteCredentials = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const gateway = String(req.params.gateway || "").toLowerCase();

    const result = await gatewayService.deleteGatewayCredentialsDB(tenantId, gateway);

    await audit.record(
      {
        action: audit.ACTIONS.DELETE,
        entity: "gateway_credentials",
        entity_id: null,
        summary: `Gateway credentials deleted for "${gateway}"`,
        after: { gateway },
      },
      audit.contextFromRequest(req)
    );

    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Test the credentials of a gateway.
 */
exports.testConnection = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const gateway = String(req.params.gateway || "").toLowerCase();

    const result = await gatewayService.testGatewayConnectionDB(tenantId, gateway);
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Create a dynamic UPI QR that quotes the exact amount that is due.
 */
exports.createUpiQr = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const {
      amount_minor = null,
      invoice_id = null,
      split_share_minor = null,
      currency = "INR",
      reference = null,
      description = null,
      payment_id = null,
      order_id = null,
      expires_at = null,
    } = req.body || {};

    const qr = await gatewayService.createUpiQrCodeDB(tenantId, {
      amountMinor: amount_minor,
      invoiceId: invoice_id,
      splitShareMinor: split_share_minor,
      currency,
      reference,
      description,
      paymentId: payment_id,
      orderId: order_id,
      expiresAt: expires_at,
    });

    return res.status(201).json({ success: true, data: qr });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};
