/**
 * Dining UI building blocks — StateBlock re-exported from shared components/ui.
 */

import React from "react";

export { StateBlock } from "../../../components/ui/StateBlock";

export function Modal({ open, title, onClose, children, footer }) {
  if (!open) return null;

  return (
    <dialog className="modal modal-open" open>
      <div className="modal-box overflow-y-visible border border-mealy-border-green">
        <h3 className="font-bold text-lg text-mealy-text">{title}</h3>
        <div className="my-4">{children}</div>
        <div className="modal-action">
          {footer || (
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl transition active:scale-95 border px-4 py-3 text-mealy-text border-mealy-border-green bg-mealy-card-bg hover:bg-mealy-button-hover"
            >
              Close
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}

export function StatusBadge({ status, label }) {
  const value = String(status || "").toLowerCase();
  const tone =
    {
      available: "badge-success",
      confirmed: "badge-info",
      seated: "badge-primary",
      ready: "badge-success",
      delivered: "badge-success",
      active: "badge-success",
      completed: "badge-success",
      ordering: "badge-warning",
      preparing: "badge-warning",
      pending: "badge-warning",
      notified: "badge-warning",
      billing: "badge-accent",
      cancelled: "badge-error",
      failed: "badge-error",
      no_show: "badge-error",
      blocked: "badge-error",
      inactive: "badge-ghost",
      unavailable: "badge-ghost",
      cleaning: "badge-ghost",
      expired: "badge-ghost",
    }[value] || "badge-ghost";

  return <span className={`badge badge-sm ${tone}`}>{label || value}</span>;
}
