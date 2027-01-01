/**
 * Inventory UI building blocks — re-exported from shared featurePrimitives,
 * plus inventory-specific StatusPill, NumberCell, and StatTile.
 */

import React from "react";

export {
  LoadingState,
  EmptyState,
  ErrorState,
  Card,
  PrimaryButton,
  GhostButton,
  DangerButton,
  Field,
  inputClass,
  StatusBadge,
} from "../../../components/ui/featurePrimitives";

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
    <span className={`badge badge-sm whitespace-nowrap ${styles[status] || "bg-gray-100 text-gray-700"}`}>
      {label || status}
    </span>
  );
}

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

export function StatTile({ label, value, tone = "default" }) {
  const tones = {
    default: "text-mealy-text",
    good: "text-green-600",
    warn: "text-yellow-600",
    bad: "text-red-600",
  };
  return (
    <div className="rounded-2xl border border-mealy-border-green bg-mealy-card-bg p-4">
      <p className="text-xs uppercase tracking-wide text-gray-500">{label}</p>
      <p className={`mt-1 text-xl font-semibold ${tones[tone] || tones.default}`}>{value}</p>
    </div>
  );
}
