/**
 * Accounting UI building blocks — re-exported from shared sectionPrimitives,
 * plus accounting-specific MetricTile, PageHeader, formatMoney, and Screen.
 */

import React from "react";
import { LoadingState, ErrorState, EmptyState } from "../../../components/ui/sectionPrimitives";

export {
  Card,
  StatusBadge,
  LoadingState,
  ErrorState,
  EmptyState,
  KeyValueTable,
  SimpleTable,
  Field,
} from "../../../components/ui/sectionPrimitives";

export function MetricTile({ label, value, tone }) {
  const toneClass =
    tone === "error"
      ? "text-red-600"
      : tone === "success"
        ? "text-emerald-600"
        : "text-foreground";

  return (
    <div className="rounded-xl border border-mealy-border-green bg-background px-4 py-3">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-mealy-text">{label}</p>
      <p className={`mt-1 text-lg font-bold ${toneClass}`}>{value}</p>
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div>
        <h3 className="text-3xl font-light text-mealy-text">{title}</h3>
        {subtitle && <p className="mt-1 text-sm text-mealy-gray">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function formatMoney(value, currency = "INR") {
  const number = Number(value || 0);
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
    }).format(number);
  } catch (e) {
    return `${currency} ${number.toFixed(2)}`;
  }
}

export function Screen({ isLoading, error, onRetry, isEmpty, emptyMessage, loadingLabel, errorLabel, children }) {
  if (isLoading) return <LoadingState label={loadingLabel} />;
  if (error) return <ErrorState message={errorLabel} onRetry={onRetry} />;
  if (isEmpty) return <EmptyState message={emptyMessage} />;
  return children;
}
