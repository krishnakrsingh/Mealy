/**
 * Shared building blocks for the inventory & procurement screens.
 *
 * They guarantee that every screen has the same loading / empty / error
 * treatment, which is part of the definition of done.
 */

import React from "react";
import { IconAlertTriangle, IconInbox } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";

export function LoadingState({ label = "Loading…" }) {
  return (
    <div className="flex w-full items-center justify-center gap-3 py-16 text-gray-500">
      <span className="loading loading-spinner loading-sm" />
      <span>{label}</span>
    </div>
  );
}

export function EmptyState({ label = "Nothing here yet", action = null }) {
  return (
    <div className="flex w-full flex-col items-center justify-center gap-2 py-16 text-gray-500">
      <IconInbox stroke={iconStroke} size={40} />
      <p className="text-center text-sm">{label}</p>
      {action}
    </div>
  );
}

export function ErrorState({ label = "Something went wrong", onRetry = null, retryLabel = "Retry" }) {
  return (
    <div className="flex w-full flex-col items-center justify-center gap-2 py-16 text-red-500">
      <IconAlertTriangle stroke={iconStroke} size={40} />
      <p className="text-center text-sm">{label}</p>
      {onRetry ? (
        <button
          onClick={onRetry}
          className="rounded-lg border border-restro-border-green px-3 py-1 text-sm text-restro-text hover:bg-restro-button-hover"
        >
          {retryLabel}
        </button>
      ) : null}
    </div>
  );
}

export function Card({ title = null, subtitle = null, actions = null, children }) {
  return (
    <div className="mb-6 w-full rounded-2xl border border-restro-border-green bg-restro-card-bg p-4">
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            {title ? <h3 className="text-lg font-semibold text-restro-text">{title}</h3> : null}
            {subtitle ? <p className="text-sm text-gray-500">{subtitle}</p> : null}
          </div>
          {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
        </div>
      )}
      {children}
    </div>
  );
}

export function PrimaryButton({ children, ...rest }) {
  return (
    <button
      {...rest}
      className="rounded-xl border border-restro-border-green bg-restro-green px-4 py-2 text-sm text-white transition hover:bg-restro-green-button-hover active:scale-95 disabled:opacity-50"
    >
      {children}
    </button>
  );
}

export function GhostButton({ children, ...rest }) {
  return (
    <button
      {...rest}
      className="rounded-xl border border-restro-border-green bg-restro-card-bg px-4 py-2 text-sm text-restro-text transition hover:bg-restro-button-hover active:scale-95 disabled:opacity-50"
    >
      {children}
    </button>
  );
}

export function DangerButton({ children, ...rest }) {
  return (
    <button
      {...rest}
      className="rounded-xl border border-restro-border-green bg-restro-bg-red px-4 py-2 text-sm text-restro-text transition hover:bg-restro-red-hover active:scale-95 disabled:opacity-50"
    >
      {children}
    </button>
  );
}

export function Field({ label, children, hint = null }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm text-gray-500">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-xs text-gray-500">{hint}</span> : null}
    </label>
  );
}

export const inputClass =
  "text-sm w-full rounded-lg px-3 py-2 border border-restro-border-green bg-transparent text-restro-text focus:outline-restro-border-green";

export function StatusBadge({ active }) {
  return (
    <span className={`badge badge-sm ${active ? "badge-success" : "badge-ghost"}`}>
      {active ? "Active" : "Inactive"}
    </span>
  );
}

/**
 * A coloured badge for a status coming from the API.
 * @param {string} status
 */
export function StatusPill({ status, label }) {
  const styles = {
    draft: "bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200",
    pending_approval: "bg-yellow-100 text-yellow-700 dark:bg-yellow-900 dark:text-yellow-300",
    approved: "bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300",
    ordered: "bg-indigo-100 text-indigo-700 dark:bg-indigo-900 dark:text-indigo-300",
    partially_received: "bg-purple-100 text-purple-700 dark:bg-purple-900 dark:text-purple-300",
    received: "bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300",
    in_transit: "bg-indigo-100 text-indigo-700 dark:bg-indigo-900 dark:text-indigo-300",
    completed: "bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300",
    cancelled: "bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300",
    posted: "bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300",
    pending: "bg-yellow-100 text-yellow-700 dark:bg-yellow-900 dark:text-yellow-300",
    counted: "bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300",
    rejected: "bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300",
    active: "bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300",
    quarantine: "bg-orange-100 text-orange-700 dark:bg-orange-900 dark:text-orange-300",
    expired: "bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300",
    depleted: "bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200",
    consumed: "bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200",
  };
  return (
    <span
      className={`badge badge-sm whitespace-nowrap ${styles[status] || "bg-gray-100 text-gray-700"}`}
    >
      {label || status}
    </span>
  );
}

/**
 * A number cell that never renders NaN.
 */
export function NumberCell({ value, suffix }) {
  const number = Number(value);
  if (!Number.isFinite(number)) return <span>-</span>;
  return (
    <span>
      {number.toLocaleString()}
      {suffix ? <span className="ml-1 text-xs text-gray-500">{suffix}</span> : null}
    </span>
  );
}

/**
 * A simple stat tile.
 */
export function StatTile({ label, value, tone = "default" }) {
  const tones = {
    default: "text-restro-text",
    good: "text-green-600",
    warn: "text-yellow-600",
    bad: "text-red-600",
  };
  return (
    <div className="rounded-2xl border border-restro-border-green bg-restro-card-bg p-4">
      <p className="text-xs uppercase tracking-wide text-gray-500">{label}</p>
      <p className={`mt-1 text-xl font-semibold ${tones[tone] || tones.default}`}>{value}</p>
    </div>
  );
}
