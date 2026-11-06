/**
 * Small shared building blocks of the dining screens (loading / empty / error
 * states, a modal and a status badge).
 */

import React from "react";
import { IconAlertTriangle, IconInbox, IconRefresh } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";

/**
 * The loading / error / empty wrapper of a screen.
 */
export function StateBlock({
  isLoading,
  error,
  isEmpty,
  onRetry,
  loadingText = "Loading…",
  errorText = "Could not load the data.",
  emptyText = "Nothing here yet",
  children,
}) {
  if (isLoading) {
    return (
      <div className="mt-10 flex items-center justify-center gap-3 text-restro-text">
        <span className="loading loading-spinner loading-md" />
        <span>{loadingText}</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="mt-10 rounded-2xl border border-restro-border-green p-8 text-center">
        <IconAlertTriangle
          size={38}
          stroke={iconStroke}
          className="mx-auto text-restro-red"
        />
        <p className="mt-3 text-restro-text">{errorText}</p>
        <p className="mt-1 text-xs text-restro-gray">{error?.message}</p>
        {onRetry ? (
          <button
            onClick={onRetry}
            className="mt-4 text-sm rounded-lg border px-3 py-2 flex items-center gap-1 mx-auto text-restro-text bg-restro-gray border-restro-border-green hover:bg-restro-button-hover"
          >
            <IconRefresh size={16} stroke={iconStroke} /> Retry
          </button>
        ) : null}
      </div>
    );
  }

  if (isEmpty) {
    return (
      <div className="mt-10 rounded-2xl border border-dashed border-restro-border-green p-12 text-center">
        <IconInbox size={42} stroke={iconStroke} className="mx-auto text-restro-gray" />
        <p className="mt-4 text-restro-text">{emptyText}</p>
      </div>
    );
  }

  return children;
}

/**
 * A daisyUI modal.
 */
export function Modal({ open, title, onClose, children, footer }) {
  if (!open) return null;

  return (
    <dialog className="modal modal-open" open>
      <div className="modal-box overflow-y-visible border border-restro-border-green">
        <h3 className="font-bold text-lg text-restro-text">{title}</h3>
        <div className="my-4">{children}</div>
        <div className="modal-action">
          {footer || (
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl transition active:scale-95 border px-4 py-3 text-restro-text border-restro-border-green bg-restro-card-bg hover:bg-restro-button-hover"
            >
              Close
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}

/**
 * A coloured badge for a status.
 */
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
