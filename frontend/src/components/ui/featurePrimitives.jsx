/**
 * Shared presentational primitives for Mealy feature screens.
 * Consolidates duplicated building blocks from views/features/<area>/ui.jsx.
 */

import React from "react";
import { IconAlertTriangle, IconInbox } from "@tabler/icons-react";
import { iconStroke } from "../../config/config";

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
          className="rounded-lg border border-mealy-border-green px-3 py-1 text-sm text-mealy-text hover:bg-mealy-button-hover"
        >
          {retryLabel}
        </button>
      ) : null}
    </div>
  );
}

export function Card({ title = null, subtitle = null, actions = null, children }) {
  return (
    <div className="mb-6 w-full rounded-2xl border border-mealy-border-green bg-mealy-card-bg p-4">
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            {title ? <h3 className="text-lg font-semibold text-mealy-text">{title}</h3> : null}
            {subtitle ? <p className="text-sm text-gray-500">{subtitle}</p> : null}
          </div>
          {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
        </div>
      )}
      {children}
    </div>
  );
}

export function PrimaryButton({ children, className = "", ...rest }) {
  return (
    <button
      {...rest}
      className={`rounded-xl border border-mealy-border-green bg-mealy-green px-4 py-2 text-sm text-white transition hover:bg-mealy-green-button-hover active:scale-95 disabled:opacity-50 ${className}`}
    >
      {children}
    </button>
  );
}

export function GhostButton({ children, className = "", ...rest }) {
  return (
    <button
      {...rest}
      className={`rounded-xl border border-mealy-border-green bg-mealy-card-bg px-4 py-2 text-sm text-mealy-text transition hover:bg-mealy-button-hover active:scale-95 disabled:opacity-50 ${className}`}
    >
      {children}
    </button>
  );
}

export function DangerButton({ children, className = "", ...rest }) {
  return (
    <button
      {...rest}
      className={`rounded-xl border border-mealy-border-green bg-mealy-bg-red px-4 py-2 text-sm text-mealy-text transition hover:bg-mealy-red-hover active:scale-95 disabled:opacity-50 ${className}`}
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
  "text-sm w-full rounded-lg px-3 py-2 border border-mealy-border-green bg-transparent text-mealy-text focus:outline-mealy-border-green";

export function StatusBadge({ active }) {
  return (
    <span className={`badge badge-sm ${active ? "badge-success" : "badge-ghost"}`}>
      {active ? "Active" : "Inactive"}
    </span>
  );
}
