/**
 * Shared building blocks for the workforce screens.
 *
 * They guarantee that every screen has the same loading / empty / error
 * treatment, which is part of the definition of done.
 */

import React from "react";
import { IconAlertTriangle, IconInbox } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { formatMinor } from "./api";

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

export function ErrorState({ label = "Something went wrong", onRetry = null }) {
  return (
    <div className="flex w-full flex-col items-center justify-center gap-2 py-16 text-red-500">
      <IconAlertTriangle stroke={iconStroke} size={40} />
      <p className="text-center text-sm">{label}</p>
      {onRetry ? (
        <button
          onClick={onRetry}
          className="rounded-lg border border-restro-border-green px-3 py-1 text-sm text-restro-text hover:bg-restro-button-hover"
        >
          Retry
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

export function PrimaryButton({ children, className = "", ...rest }) {
  return (
    <button
      {...rest}
      className={`rounded-xl border border-restro-border-green bg-restro-green px-4 py-2 text-sm text-white transition hover:bg-restro-green-button-hover active:scale-95 disabled:opacity-50 ${className}`}
    >
      {children}
    </button>
  );
}

export function GhostButton({ children, className = "", ...rest }) {
  return (
    <button
      {...rest}
      className={`rounded-xl border border-restro-border-green bg-restro-card-bg px-4 py-2 text-sm text-restro-text transition hover:bg-restro-button-hover active:scale-95 disabled:opacity-50 ${className}`}
    >
      {children}
    </button>
  );
}

export function DangerButton({ children, className = "", ...rest }) {
  return (
    <button
      {...rest}
      className={`rounded-xl border border-restro-border-green bg-restro-bg-red px-4 py-2 text-sm text-restro-text transition hover:bg-restro-red-hover active:scale-95 disabled:opacity-50 ${className}`}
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

export function Money({ minor, currency = "INR" }) {
  return <span className="font-mono">{formatMinor(minor, currency)}</span>;
}

export function StatusBadge({ active }) {
  return (
    <span className={`badge badge-sm ${active ? "badge-success" : "badge-ghost"}`}>
      {active ? "Active" : "Inactive"}
    </span>
  );
}

export function Modal({ title, onClose, children, footer = null }) {
  return (
    <dialog className="modal modal-open" open>
      <div className="modal-box overflow-y-visible border border-restro-border-green">
        <h3 className="font-bold text-lg text-restro-text">{title}</h3>
        <div className="my-4">{children}</div>
        {footer ? <div className="modal-action">{footer}</div> : null}
        <button
          type="button"
          onClick={onClose}
          className="absolute right-4 top-4 rounded-full px-2 text-gray-500 hover:bg-restro-button-hover"
        >
          ✕
        </button>
      </div>
    </dialog>
  );
}

export function Table({ headers, children, empty = null }) {
  if (empty) return empty;
  return (
    <div className="overflow-x-auto">
      <table className="table table-sm w-full">
        <thead>
          <tr>
            {headers.map((header) => (
              <th key={header}>{header}</th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
