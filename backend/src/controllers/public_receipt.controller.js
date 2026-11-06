/**
 * The public receipt.
 *
 * The link carries a signed, expiring token; the receipt itself is rendered
 * with the same formatter the printer uses.
 */

const { AppError } = require("../utils/errors");
const receipts = require("../services/public_receipt.service");

/**
 * Render the receipt of a signed link.
 */
exports.show = async (req, res) => {
  try {
    const verdict = receipts.verifyReceiptToken(req.params.token);
    if (!verdict.valid) {
      if (verdict.reason === "EXPIRED_TOKEN") {
        throw AppError.notFound("RECEIPT_EXPIRED", "This receipt link has expired");
      }
      throw AppError.notFound("RECEIPT_INVALID", "This receipt link is not valid");
    }

    const receipt = await receipts.getReceipt(
      Number(verdict.payload.tenant_id),
      Number(verdict.payload.order_id)
    );

    return res.status(200).json({
      success: true,
      data: {
        receipt,
        expires_at: new Date(Number(verdict.payload.exp)).toISOString(),
      },
    });
  } catch (error) {
    if (error.status) throw error;
    console.error("[public-receipt] the receipt could not be rendered:", error.message);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};
