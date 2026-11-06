import React from "react";
import { Link } from "react-router-dom";
import { IconCash, IconChevronDown } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";

/**
 * The billing menu.
 *
 * It is rendered by the POS, Orders and Invoices screens so the new billing
 * screens are reachable without adding a separate entry in the navbar.
 */
const LINKS = [
  { to: "/dashboard/billing/discounts", label: "Discounts" },
  { to: "/dashboard/billing/coupons", label: "Coupons" },
  { to: "/dashboard/billing/payment-methods", label: "Payment methods" },
  { to: "/dashboard/billing/cash-session", label: "Cash session" },
  { to: "/dashboard/billing/shifts", label: "Shifts" },
  { to: "/dashboard/billing/day-close", label: "Day close" },
  { to: "/dashboard/billing/split-bill", label: "Split bill" },
  { to: "/dashboard/billing/refunds", label: "Refunds" },
  { to: "/dashboard/billing/tips", label: "Tips" },
  { to: "/dashboard/billing/gst", label: "GST" },
  { to: "/dashboard/billing/number-policies", label: "Numbering" },
];

export default function BillingMenu({ className = "" }) {
  return (
    <div className={`dropdown dropdown-end ${className}`}>
      <div
        tabIndex={0}
        role="button"
        className="text-sm rounded-lg border transition active:scale-95 hover:shadow-lg px-2 py-1 flex items-center gap-1 text-restro-text bg-restro-gray border-restro-border-green hover:bg-restro-button-hover"
      >
        <IconCash size={18} stroke={iconStroke} /> Billing
        <IconChevronDown size={14} stroke={iconStroke} />
      </div>
      <ul
        tabIndex={0}
        className="dropdown-content menu z-50 mt-2 w-56 rounded-2xl border border-restro-border-green bg-restro-card-bg p-2 shadow"
      >
        {LINKS.map((link) => (
          <li key={link.to}>
            <Link to={link.to} className="text-sm text-restro-text">
              {link.label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export { LINKS as BILLING_LINKS };
