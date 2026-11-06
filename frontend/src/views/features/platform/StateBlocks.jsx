import React from "react";
import { IconAlertTriangle, IconInbox } from "@tabler/icons-react";

/** The loading state of a platform screen. */
export function LoadingState({ label = "Loading..." }) {
  return (
    <div className="mt-10 flex items-center justify-center gap-3 text-restro-text">
      <span className="loading loading-spinner loading-md" />
      <span>{label}</span>
    </div>
  );
}

/** The error state of a platform screen. */
export function ErrorState({ message = "Something went wrong.", onRetry }) {
  return (
    <div className="mt-10 rounded-2xl border border-restro-border-green p-8 text-center">
      <IconAlertTriangle size={40} className="mx-auto text-restro-red" />
      <p className="mt-3 text-restro-text">{message}</p>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="mt-4 rounded-lg border border-restro-border-green px-4 py-2 text-sm text-restro-text transition hover:bg-restro-button-hover"
        >
          Retry
        </button>
      ) : null}
    </div>
  );
}

/** The empty state of a platform screen. */
export function EmptyState({ message = "Nothing here yet.", icon: Icon = IconInbox }) {
  return (
    <div className="mt-10 rounded-2xl border border-dashed border-restro-border-green p-12 text-center">
      <Icon size={42} className="mx-auto text-restro-gray" />
      <p className="mt-4 text-restro-text">{message}</p>
    </div>
  );
}

/** A small labelled card used by the dashboard style screens. */
export function StatCard({ label, value, hint }) {
  return (
    <div className="rounded-2xl border border-restro-border-green p-5">
      <p className="text-sm text-restro-gray">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-restro-text">{value}</p>
      {hint ? <p className="mt-1 text-xs text-restro-gray">{hint}</p> : null}
    </div>
  );
}

/** Format a number of bytes for humans. */
export function formatBytes(bytes) {
  const value = Number(bytes || 0);
  if (!value) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const exponent = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
  const scaled = value / 1024 ** exponent;
  return `${scaled.toFixed(exponent === 0 ? 0 : 1)} ${units[exponent]}`;
}
