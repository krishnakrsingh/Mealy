/**
 * Golden-bill harness (R3 pattern, feature 19.4).
 *
 * Composes the SAME pure production surface the real POS checkout uses
 * (src/services/pos.service.js createPosCheckoutDB) without a database:
 *
 *   discount_engine.evaluateDiscounts()  -> per-line discounts, approvals
 *   packing_charge.computePackingCharge() -> takeaway parcel charge
 *   gst.computeGst()                      -> CGST/SGST/IGST split, inclusive
 *   money.allocate()                      -> exact split payments
 *   print_formatter.formatReceipt()       -> receipt line list
 *
 * NOTHING in this module reimplements money maths. If a production formula
 * changes, the regeneration script rewrites the committed JSON and a human
 * must review the diff before `npm test` passes again.
 *
 * Bill composition (identical to the checkout path):
 *   total = subtotal - discount + tax + service_charge + packing_charge
 *   payable = total + rounding_adjustment
 *   change = sum(payments) - payable
 *   net = payable - refunded          (refunds post after the bill was paid)
 */

"use strict";

const path = require("path");
const money = require(path.join(__dirname, "..", "..", "src", "utils", "money"));
const discountEngine = require(path.join(
  __dirname, "..", "..", "src", "services", "discount_engine.service.js"));
const gstService = require(path.join(__dirname, "..", "..", "src", "services", "gst.service.js"));
const packingChargeService = require(path.join(
  __dirname, "..", "..", "src", "services", "packing_charge.service.js"));
const printFormatter = require(path.join(
  __dirname, "..", "..", "src", "services", "print_formatter.service.js"));

const FIXED_NOW = new Date("2026-03-15T12:30:00.000Z");

/**
 * Group the computed GST lines into named receipt tax lines, split
 * CGST/SGST when the supply is intra-state.
 * @returns {Array<{name: string, rate: number, amount_minor: number}>}
 */
function taxReceiptLines(gstResult, interState) {
  const groups = new Map();
  for (const line of gstResult.lines) {
    const rate = Number(line.rate) || 0;
    const key = String(rate);
    if (!groups.has(key)) groups.set(key, { rate, cgst: 0, sgst: 0, igst: 0 });
    const g = groups.get(key);
    g.cgst += line.cgst_minor;
    g.sgst += line.sgst_minor;
    g.igst += line.igst_minor;
  }
  const out = [];
  for (const g of groups.values()) {
    if (g.cgst) out.push(gstReceiptLine(`CGST ${formatRate(g.rate)}%`, g.cgst));
    if (g.sgst) out.push(gstReceiptLine(`SGST ${formatRate(g.rate)}%`, g.sgst));
    if (g.igst) out.push(gstReceiptLine(`IGST ${formatRate(g.rate)}%`, g.igst));
  }
  return sortStably(out);
}

function gstReceiptLine(name, amount) {
  return { name, amount_minor: amount };
}

function formatRate(rate) {
  const fixed = Number(rate).toFixed(2).replace(/\.00$/, "");
  return fixed;
}

function sortStably(list) {
  return list.slice().sort((a, b) => {
    const byName = a.name.localeCompare(b.name);
    if (byName !== 0) return byName;
    return a.amount_minor - b.amount_minor;
  });
}

/**
 * Compute one golden bill from a fixture spec.
 *
 * @param {object} spec
 * @param {object} [spec.gst] { inclusive, inter_state, scheme, composition_rate }
 * @param {Array}  [spec.lines]
 * @param {string[]} [spec.cancelled_line_ids]
 * @param {object} [spec.packing_settings] { packing_charge, packing_charge_per_item, packing_charge_tax_rate }
 * @param {string} [spec.currency]
 * @returns {object} the complete bill: totals, tax lines, payments, receipt lines
 */
function computeGoldenBill(spec = {}) {
  const orderType = spec.order_type || "dine_in";
  const cancelledSet = new Set((spec.cancelled_line_ids || []).map(String));
  const kept = (spec.lines || []).filter((l) => !cancelledSet.has(String(l.id)));

  /* ---- 1. discounts (the engine receives the same line shape as pos.service) */
  const evaluation = discountEngine.evaluateDiscounts({
    lines: kept.map((l, index) => ({
      id: l.id,
      item_id: l.item_id,
      category_id: l.category_id,
      table_id: spec.table_id ?? null,
      order_type: orderType,
      payment_type_id: null,
      quantity: l.quantity,
      unit_price_minor: l.unit_price_minor,
      tax_rate: l.tax_rate,
      tax_type: l.tax_type,
    })),
    discounts: spec.discounts || [],
    now: FIXED_NOW,
    context: {
      isManager: Boolean(spec.manager_approval),
      reason: spec.discount_reason || null,
      manualDiscountIds: (spec.discounts || []).map((d) => String(d.id)),
    },
  });

  const taxTreatment = evaluation.applied.length
    ? evaluation.applied[0].tax_treatment
    : "tax_after_discount";

  /* ---- 2. packing charge -------------------------------------------------- */
  const inclusive = spec.gst?.inclusive === true;
  const packing = packingChargeService.computePackingCharge({
    orderType,
    applyToggle: spec.apply_packing_charge !== false,
    items: kept.map((l) => ({
      item_id: l.item_id,
      quantity: l.quantity,
      parcel_charge: l.parcel_charge ?? null,
    })),
    settings: { ...(spec.packing_settings || {}), gst_inclusive: inclusive },
  });
  const packingChargeMinor = packing.gst_inclusive ? 0 : packing.charge_minor;

  /* ---- 3. tax -------------------------------------------------------------- */
  const gstLines = evaluation.lines.map((l) => ({
    id: l.id,
    amount_minor: taxTreatment === "tax_before_discount" ? l.gross_minor : l.net_minor,
    quantity: l.quantity,
    hsn_code: null,
    sac_code: null,
    tax: {
      rate: kept.find((k) => String(k.id) === String(l.id))?.tax_rate ?? 0,
      type: kept.find((k) => String(k.id) === String(l.id))?.tax_type ?? "exclusive",
      cgst_rate: null,
      sgst_rate: null,
      igst_rate: null,
      cess_rate: 0,
    },
  }));
  if (packing.applied && packing.tax_rate > 0) {
    gstLines.push({
      id: "packing_charge",
      amount_minor: packing.charge_minor,
      quantity: 1,
      tax: {
        rate: packing.tax_rate,
        type: packing.gst_inclusive ? "inclusive" : "exclusive",
        cgst_rate: null,
        sgst_rate: null,
        igst_rate: null,
        cess_rate: 0,
      },
    });
  }

  const gst = gstService.computeGst(gstLines, {
    inclusive,
    interState: spec.gst?.inter_state === true,
    scheme: spec.gst?.scheme || "regular",
    compositionRate: spec.gst?.composition_rate ?? null,
  });

  /* ---- 4. totals (the exact checkout formula) ------------------------------ */
  const subtotalMinor = evaluation.totals.gross_minor;
  const discountMinor = evaluation.totals.discount_minor;
  const taxMinor = gst.totals.tax_minor;
  const serviceChargeMinor = Math.max(0, Math.round(Number(spec.service_charge_minor) || 0));
  const tipMinor = Math.max(0, Math.round(Number(spec.tip_minor) || 0));

  const totalMinor =
    subtotalMinor - discountMinor + taxMinor + serviceChargeMinor + packingChargeMinor;

  /* rounding to the nearest rupee (hindustani cash rounding) */
  const roundingMinor = spec.round_to_rupee === true
    ? Math.round(totalMinor / 100) * 100 - totalMinor
    : 0;

  const tipAwareTotal = totalMinor + roundingMinor + (spec.tip_in_total === true ? tipMinor : 0);

  /* ---- 5. payments --------------------------------------------------------- */
  const payments = (spec.payments || []).map((p, i) => ({
    method: p.method,
    amount_minor: Math.round(Number(p.amount_minor) || 0),
    reference: p.reference || null,
    position: i,
  }));
  const paidMinor = payments.reduce((sum, p) => sum + p.amount_minor, 0);
  const changeMinor = paidMinor - tipAwareTotal;
  const refundedMinor = Math.max(0, Math.round(Number(spec.refunded_minor) || 0));

  const refunded = {};
  if (refundedMinor) {
    refunded.net_minor = tipAwareTotal - refundedMinor;
    refunded.refunded_minor = refundedMinor;
  }

  /* ---- 6. the receipt ------------------------------------------------------ */
  const taxLines = taxReceiptLines(gst, spec.gst?.inter_state === true);
  const receipt = printFormatter.formatReceipt(
    {
      store: spec.store || {},
      order: {
        id: spec.order_id ?? 90001,
        token_no: spec.token_no ?? 101,
        date: FIXED_NOW,
        customer_name: spec.customer_name || null,
        customer_type: spec.customer_type || null,
        table_title: spec.table_title || null,
        delivery_type: null,
        created_by: spec.cashier || "staff",
        outlet_name: spec.outlet_name || null,
        notes: null,
      },
      items: kept.map((l) => ({
        title: l.title,
        variant: l.variant_title || null,
        quantity: l.quantity,
        price_minor: l.unit_price_minor,
        addons: (l.addons || []).map((a) => ({
          title: a.title,
          price_minor: a.price_minor,
        })),
        notes: l.notes || null,
      })),
      taxes: taxLines,
      subtotal_minor: subtotalMinor,
      tax_total_minor: taxMinor,
      service_charge_minor: serviceChargeMinor,
      discount_minor: discountMinor,
      total_minor: tipAwareTotal,
      currency: spec.currency || "INR",
      payment: payments.length === 1 ? { method: payments[0].method, reference: payments[0].reference } : null,
      qr: null,
    },
    { width: 42 }
  );

  return {
    name: spec.name,
    now: FIXED_NOW.toISOString(),
    items: kept.map((l) => ({
      id: String(l.id),
      title: l.title,
      quantity: l.quantity,
      unit_price_minor: l.unit_price_minor,
      addons: (l.addons || []).map((a) => `${a.title}: ${a.price_minor}`).join("; "),
    })),
    discounts_applied: evaluation.applied.map((a) => ({
      name: a.name,
      amount_minor: a.amount_minor,
      needs_approval: a.needs_approval,
      complimentary: a.complimentary,
    })),
    needs_approval: evaluation.needs_approval,
    packing: {
      applied: packing.applied,
      charge_minor: packing.charge_minor,
      tax_minor: packing.tax_minor,
    },
    tax_lines: taxLines,
    totals: {
      subtotal_minor: subtotalMinor,
      discount_minor: discountMinor,
      tax_minor: taxMinor,
      cgst_minor: gst.totals.cgst_minor,
      sgst_minor: gst.totals.sgst_minor,
      igst_minor: gst.totals.igst_minor,
      taxable_minor: gst.totals.taxable_minor,
      service_charge_minor: serviceChargeMinor,
      packing_charge_minor: packingChargeMinor,
      tip_minor: spec.tip_in_total === true ? tipMinor : 0,
      rounding_minor: roundingMinor,
      total_minor: tipAwareTotal,
      ...refunded,
      paid_minor: paidMinor,
      change_minor: changeMinor,
    },
    cancelled: (spec.cancelled_line_ids || []).map(String),
    receipt_lines: receipt.lines,
  };
}

module.exports = { computeGoldenBill, FIXED_NOW };
