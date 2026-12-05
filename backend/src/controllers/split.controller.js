const {
  createSplitInvoices,
  getSplitGroupDB,
  listSplitGroupsDB,
  planSplit,
} = require("../services/split.service");
const { AppError } = require("../utils/errors");

/**
 * Split a bill. The child invoices always sum exactly to the parent.
 */
exports.splitInvoice = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const {
      invoice_id,
      mode = "equal",
      allocations = null,
      outlet_id = null,
      business_date = null,
    } = req.body || {};

    const result = await createSplitInvoices(
      tenantId,
      Number(invoice_id),
      mode,
      allocations,
      { username, outletId: outlet_id, businessDate: business_date }
    );

    return res.status(201).json({
      success: true,
      data: {
        group_key: result.group_key,
        parent_invoice_id: result.parent_invoice_id,
        mode: result.mode,
        total_minor: result.total_minor,
        children: result.children,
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
 * Preview a split without creating anything.
 */
exports.previewSplit = async (req, res) => {
  try {
    const {
      mode = "equal",
      allocations = null,
      total_minor = 0,
      lines = [],
      invoice_id = null,
    } = req.body || {};

    // A preview for a specific invoice must not green-light a split that the
    // real POST would reject: verify the invoice exists for this tenant.
    if (invoice_id !== null && invoice_id !== undefined) {
      const { query } = require("../db/pool");
      const rows = await query(`SELECT id, total, is_credit_note FROM invoices WHERE id = ? AND tenant_id = ?`, [
        Number(invoice_id),
        req.user.tenant_id,
      ]);
      const invoice = rows[0];
      if (!invoice) throw AppError.notFound("INVOICE_NOT_FOUND", "Invoice not found");
      if (invoice.is_credit_note) {
        throw AppError.badRequest("INVOICE_NOT_CREDIT_NOTE", "A credit note cannot be split");
      }
    }

    const plan = planSplit({
      parentTotalMinor: Number(total_minor) || 0,
      mode,
      allocations,
      lines,
    });
    return res.status(200).json({ success: true, data: plan });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.getSplitGroup = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getSplitGroupDB(tenantId, req.params.groupKey);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.listSplitGroups = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await listSplitGroupsDB(tenantId, req.query.limit);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};
