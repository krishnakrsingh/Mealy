/**
 * Small shared building blocks of the customer screens (loading / empty / error
 * states and a status badge).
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
 * A coloured badge for a status.
 */
export function StatusBadge({ status, label }) {
  const value = String(status || "").toLowerCase();
  const tone =
    {
      active: "badge-success",
      completed: "badge-success",
      ready: "badge-success",
      confirmed: "badge-info",
      in_preparation: "badge-warning",
      preparing: "badge-warning",
      pending: "badge-warning",
      created: "badge-ghost",
      cancelled: "badge-error",
      failed: "badge-error",
      expired: "badge-ghost",
      blocked: "badge-ghost",
      inactive: "badge-ghost",
    }[value] || "badge-ghost";

  return <span className={`badge badge-sm ${tone}`}>{label || value}</span>;
}

/**
 * The field of a form.
 */
export function Field({ id, label, type = "text", value, onChange, placeholder, hint }) {
  return (
    <div>
      <label className="mb-1 block text-gray-500 text-sm" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        type={type}
        className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
        value={value ?? ""}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
      {hint ? <p className="mt-1 text-xs text-restro-gray">{hint}</p> : null}
    </div>
  );
}
