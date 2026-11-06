/**
 * The golden-bill fixture orders (R3 pattern).
 *
 * Every fixture is a KNOWN-CORRECT bill: the totals were verified by hand
 * (bill arithmetic done independently in the review notes) and committed to
 * `golden-bills.expected.json`. A change of output regenerates the file via
 * `node scripts/regenerate-golden.js` — run BY A HUMAN, reviewed BY A HUMAN.
 *
 * Fixture catalogue:
 *   1. dine-in with a variant price + a priced addon, tax-inclusive line
 *   2. takeaway with a flat packing charge (taxed)
 *   3. percentage discount over the limit — needs a manager approval
 *   4. takeaway with a service charge, a cash tip and rupee rounding
 *   5. split payment across two methods (card + cash)
 *   6. GST CGST/SGST split across two rates (2.5% and 5%)
 *   7. a cancelled item leaves the bill entirely
 *   8. a complimentary 100% discount
 *   9. a full bill with a partial refund afterwards
 */

"use strict";

const FIXED_NOW = "2026-03-15T12:30:00.000Z";

const STORE = {
  name: "Golden Diner",
  address: "12 Butter Lane\nMumbai 400001",
  phone: "9876543210",
  gstin: "27AAAGD0000A1Z5",
};

const DISCOUNT_MANAGER_APPROVAL = {
  id: 11,
  name: "Manager courtesy 18%",
  type: "percentage",
  value: 18,
  scope: "order",
  application: "manual",
  stacking_mode: "allow",
  tax_treatment: "tax_after_discount",
  requires_approval: true,
};

const DISCOUNT_COMPLIMENTARY = {
  id: 12,
  name: "Complementary thali",
  type: "percentage",
  value: 100,
  scope: "order",
  application: "manual",
  tax_treatment: "tax_after_discount",
};

const REASON_MANAGER = {
  id: 3,
  title: "Manager courtesy",
  max_percent: 20,
  requires_manager: true,
};

const FIXTURES = {
  dine_in_variant_addon_tax_inclusive: {
    name: "dine_in_variant_addon_tax_inclusive",
    order_type: "dine_in",
    store: STORE,
    cashier: "radha",
    token_no: 101,
    table_title: "T-04",
    customer_name: "Asha Verma",
    outlet_name: "Bandra outlet",
    gst: { inclusive: false, inter_state: false, scheme: "regular" },
    lines: [
      {
        id: "L1",
        title: "Paneer Tikka",
        variant_title: "Half",
        item_id: 101,
        category_id: 10,
        quantity: 2,
        unit_price_minor: 21000, // 180 variant + 30 addon = 210
        tax_rate: 5,
        tax_type: "inclusive",
        addons: [{ title: "Extra gravy", price_minor: 3000 }],
      },
      {
        id: "L2",
        title: "Veg Burger",
        item_id: 102,
        category_id: 10,
        quantity: 1,
        unit_price_minor: 22000, // 180 + 40 addon
        tax_rate: 5,
        tax_type: "exclusive",
        addons: [{ title: "Fries", price_minor: 4000 }],
      },
    ],
    payments: [{ method: "cash", amount_minor: 67100 }],
  },

  takeaway_flat_packing_charge: {
    name: "takeaway_flat_packing_charge",
    order_type: "takeaway",
    store: STORE,
    cashier: "radha",
    token_no: 102,
    outlet_name: "Bandra outlet",
    gst: { inclusive: false, inter_state: false, scheme: "regular" },
    packing_settings: {
      packing_charge: 10,
      packing_charge_per_item: false,
      packing_charge_tax_rate: 5,
    },
    lines: [
      {
        id: "L1",
        title: "Butter Naan",
        item_id: 103,
        category_id: 11,
        quantity: 3,
        unit_price_minor: 9000,
        tax_rate: 5,
        tax_type: "exclusive",
      },
    ],
    payments: [{ method: "upi", amount_minor: 29400, reference: "UPI-9871" }],
  },

  discount_needs_manager_approval: {
    name: "discount_needs_manager_approval",
    order_type: "dine_in",
    store: STORE,
    cashier: "amit",
    token_no: 103,
    table_title: "T-11",
    gst: { inclusive: false, inter_state: false, scheme: "regular" },
    lines: [
      {
        id: "L1",
        title: "Dal Makhani",
        item_id: 104,
        category_id: 12,
        quantity: 1,
        unit_price_minor: 40000,
        tax_rate: 5,
        tax_type: "exclusive",
      },
      {
        id: "L2",
        title: "Jeera Rice",
        item_id: 105,
        category_id: 12,
        quantity: 2,
        unit_price_minor: 15000,
        tax_rate: 5,
        tax_type: "exclusive",
      },
    ],
    discounts: [DISCOUNT_MANAGER_APPROVAL],
    discount_reason: REASON_MANAGER,
    manager_approval: true,
    payments: [{ method: "cash", amount_minor: 60270 }],
  },

  takeaway_service_charge_tip_rounding: {
    name: "takeaway_service_charge_tip_rounding",
    order_type: "takeaway",
    store: STORE,
    cashier: "radha",
    token_no: 104,
    outlet_name: "Bandra outlet",
    apply_packing_charge: false,
    round_to_rupee: true,
    tip_in_total: true,
    tip_minor: 2000,
    service_charge_minor: 5000,
    gst: { inclusive: false, inter_state: false, scheme: "regular" },
    lines: [
      {
        id: "L1",
        title: "Paneer Butter Masala",
        item_id: 106,
        category_id: 12,
        quantity: 1,
        unit_price_minor: 34900,
        tax_rate: 5,
        tax_type: "exclusive",
      },
      {
        id: "L2",
        title: "Mushroom Risotto",
        item_id: 107,
        category_id: 12,
        quantity: 1,
        unit_price_minor: 54900,
        tax_rate: 5,
        tax_type: "exclusive",
      },
      {
        id: "L3",
        title: "Masala Papad",
        item_id: 108,
        category_id: 11,
        quantity: 1,
        unit_price_minor: 19900,
        tax_rate: 5,
        tax_type: "exclusive",
      },
    ],
    payments: [{ method: "cash", amount_minor: 130000 }],
  },

  split_payment_two_methods: {
    name: "split_payment_two_methods",
    order_type: "dine_in",
    store: STORE,
    cashier: "amit",
    token_no: 105,
    table_title: "T-07",
    gst: { inclusive: false, inter_state: false, scheme: "regular" },
    lines: [
      {
        id: "L1",
        title: "Chicken Biryani",
        item_id: 109,
        category_id: 13,
        quantity: 1,
        unit_price_minor: 38000,
        tax_rate: 5,
        tax_type: "exclusive",
      },
      {
        id: "L2",
        title: "Gulab Jamun",
        item_id: 110,
        category_id: 14,
        quantity: 2,
        unit_price_minor: 12000,
        tax_rate: 5,
        tax_type: "exclusive",
      },
    ],
    payments: [
      { method: "card", amount_minor: 40000, reference: "AUTH-1122" },
      { method: "cash", amount_minor: 25100 },
    ],
  },

  gst_cgst_sgst_two_rates: {
    name: "gst_cgst_sgst_two_rates",
    order_type: "dine_in",
    store: STORE,
    cashier: "radha",
    token_no: 106,
    table_title: "T-02",
    gst: { inclusive: false, inter_state: false, scheme: "regular" },
    lines: [
      {
        id: "L1",
        title: "Masala Dosa",
        item_id: 111,
        category_id: 15,
        quantity: 2,
        unit_price_minor: 24000,
        tax_rate: 2.5,
        tax_type: "exclusive",
      },
      {
        id: "L2",
        title: "Filter Coffee",
        item_id: 112,
        category_id: 15,
        quantity: 1,
        unit_price_minor: 8000,
        tax_rate: 5,
        tax_type: "exclusive",
      },
    ],
    payments: [{ method: "cash", amount_minor: 57600 }],
  },

  cancelled_item_removed: {
    name: "cancelled_item_removed",
    order_type: "dine_in",
    store: STORE,
    cashier: "amit",
    token_no: 107,
    table_title: "T-09",
    cancelled_line_ids: ["L3"],
    gst: { inclusive: false, inter_state: false, scheme: "regular" },
    lines: [
      {
        id: "L1",
        title: "Prawn Koliwada",
        item_id: 113,
        category_id: 13,
        quantity: 1,
        unit_price_minor: 50000,
        tax_rate: 5,
        tax_type: "exclusive",
      },
      {
        id: "L2",
        title: "Appam",
        item_id: 114,
        category_id: 15,
        quantity: 2,
        unit_price_minor: 13000,
        tax_rate: 5,
        tax_type: "exclusive",
      },
      {
        id: "L3",
        title: "Cancelled Sundal",
        item_id: 115,
        category_id: 15,
        quantity: 1,
        unit_price_minor: 15000,
        tax_rate: 5,
        tax_type: "exclusive",
        notes: "cancelled by the steward",
      },
    ],
    payments: [{ method: "cash", amount_minor: 79900 }],
  },

  complimentary_item: {
    name: "complimentary_item",
    order_type: "dine_in",
    store: STORE,
    cashier: "radha",
    token_no: 108,
    table_title: "T-14",
    customer_type: "Regular",
    gst: { inclusive: false, inter_state: false, scheme: "regular" },
    lines: [
      {
        id: "L1",
        title: "Special Thali",
        item_id: 116,
        category_id: 16,
        quantity: 1,
        unit_price_minor: 60000,
        tax_rate: 5,
        tax_type: "exclusive",
      },
    ],
    discounts: [DISCOUNT_COMPLIMENTARY],
    discount_reason: { id: 4, title: "House comp", requires_manager: true },
    manager_approval: true,
    payments: [{ method: "cash", amount_minor: 0 }],
  },

  partial_refund_after_payment: {
    name: "partial_refund_after_payment",
    order_type: "dine_in",
    store: STORE,
    cashier: "amit",
    token_no: 109,
    table_title: "T-21",
    gst: { inclusive: false, inter_state: false, scheme: "regular" },
    refunded_minor: 15000,
    lines: [
      {
        id: "L1",
        title: "Sizzler",
        item_id: 117,
        category_id: 13,
        quantity: 1,
        unit_price_minor: 75000,
        tax_rate: 5,
        tax_type: "exclusive",
      },
    ],
    payments: [{ method: "cash", amount_minor: 80000 }],
  },
};

module.exports = { FIXTURES, STORE, FIXED_NOW };
