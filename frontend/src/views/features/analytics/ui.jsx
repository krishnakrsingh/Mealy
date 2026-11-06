/**
 * Small presentational building blocks shared by the analytics screens.
 * Tailwind + daisyUI only, matching the rest of the platform.
 */

import React from "react";
import { IconAlertTriangle, IconInbox, IconLoader2, IconRefresh } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";

/** A titled card. */
export function Card({ title, subtitle, actions, children, className = "" }) {
  return (
    <section
      className={`rounded-2xl border border-restro-border-green bg-background shadow-sm ${className}`}
    >
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-restro-border-green px-5 py-4">
          <div>
            {title && <h2 className="font-bold text-foreground">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-xs text-restro-text">{subtitle}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

/** A coloured status pill. */
export function StatusBadge({ value, tone }) {
  const resolved =
    tone ||
    {
      success: "bg-emerald-50 text-emerald-700",
      sent: "bg-emerald-50 text-emerald-700",
      delivered: "bg-emerald-50 text-emerald-700",
      healthy: "bg-emerald-50 text-emerald-700",
      ok: "bg-emerald-50 text-emerald-700",
      failed: "bg-red-50 text-red-700",
      error: "bg-red-50 text-red-700",
      warning: "bg-amber-50 text-amber-700",
      suppressed: "bg-amber-50 text-amber-700",
      queued: "bg-sky-50 text-sky-700",
      pending: "bg-amber-50 text-amber-700",
      sent_campaign: "bg-emerald-50 text-emerald-700",
      skipped: "bg-restro-bg-gray text-restro-text",
      disabled: "bg-restro-bg-gray text-restro-text",
      unconfigured: "bg-restro-bg-gray text-restro-text",
      configured: "bg-sky-50 text-sky-700",
      draft: "bg-restro-bg-gray text-restro-text",
      cancelled: "bg-restro-bg-gray text-restro-text",
      sending: "bg-sky-50 text-sky-700",
    }[String(value || "").toLowerCase()] ||
    "bg-restro-bg-gray text-restro-text";

  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${resolved}`}>
      {String(value || "—").replace(/_/g, " ")}
    </span>
  );
}

/** A boolean pill (configured / enabled). */
export function BooleanBadge({ value, trueLabel = "Yes", falseLabel = "No" }) {
  return (
    <StatusBadge
      value={value ? trueLabel : falseLabel}
      tone={value ? "bg-emerald-50 text-emerald-700" : "bg-restro-bg-gray text-restro-text"}
    />
  );
}

/** The loading state of a screen. */
export function LoadingState({ label = "Loading..." }) {
  return (
    <div className="flex min-h-[40vh] flex-col items-center justify-center gap-3 text-restro-text">
      <IconLoader2 className="animate-spin text-restro-green" size={32} stroke={iconStroke} />
      <span className="text-sm">{label}</span>
    </div>
  );
}

/** The error state of a screen. */
export function ErrorState({ message, onRetry, retryLabel = "Try again" }) {
  return (
    <div className="mt-6 rounded-2xl border border-dashed border-red-200 bg-red-50 p-10 text-center text-red-600">
      <IconAlertTriangle className="mx-auto" size={34} stroke={iconStroke} />
      <p className="mt-3 text-sm font-semibold">{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-4 inline-flex items-center gap-2 rounded-lg border border-red-200 bg-white px-3 py-2 text-sm font-semibold text-red-600"
        >
          <IconRefresh size={16} stroke={iconStroke} />
          {retryLabel}
        </button>
      )}
    </div>
  );
}

/** The empty state of a screen. */
export function EmptyState({ message, action }) {
  return (
    <div className="mt-6 rounded-2xl border border-dashed border-restro-border-green p-12 text-center">
      <IconInbox className="mx-auto text-restro-text opacity-60" size={40} stroke={iconStroke} />
      <p className="mt-4 text-sm text-restro-text">{message}</p>
      {action}
    </div>
  );
}

/** A simple key/value table used by the detail panels. */
export function KeyValueTable({ rows = [] }) {
  if (!rows.length) return null;

  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
      {rows.map((row) => (
        <div key={row.label} className="flex items-baseline justify-between gap-3 border-b border-restro-border-green/60 py-1.5">
          <dt className="text-xs font-medium text-restro-text">{row.label}</dt>
          <dd className="text-sm font-semibold text-foreground">{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A data table with the platform look and feel. */
export function SimpleTable({ columns = [], rows = [], emptyMessage = "No data" }) {
  if (!rows.length) {
    return <p className="py-8 text-center text-sm text-restro-text">{emptyMessage}</p>;
  }

  return (
    <div className="overflow-x-auto">
      <table className="table table-sm table-zebra w-full border border-restro-border-green">
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key} className="whitespace-nowrap">
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={row.id ?? row.key ?? index}>
              {columns.map((column) => (
                <td key={column.key} className="whitespace-nowrap">
                  {column.render ? column.render(row) : row[column.key] ?? "—"}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A labelled form field. */
export function Field({ label, hint, children }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-semibold text-restro-text">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-restro-text opacity-80">{hint}</span>}
    </label>
  );
}
