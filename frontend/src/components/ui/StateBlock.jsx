/**
 * Shared loading / error / empty state wrapper for feature screens.
 * Consolidates duplicated StateBlock from customer/ui.jsx and dining/ui.jsx.
 */

import React from "react";
import { IconAlertTriangle, IconInbox, IconRefresh } from "@tabler/icons-react";
import { iconStroke } from "../../config/config";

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
      <div className="mt-10 flex items-center justify-center gap-3 text-mealy-text">
        <span className="loading loading-spinner loading-md" />
        <span>{loadingText}</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="mt-10 rounded-2xl border border-mealy-border-green p-8 text-center">
        <IconAlertTriangle size={38} stroke={iconStroke} className="mx-auto text-mealy-red" />
        <p className="mt-3 text-mealy-text">{errorText}</p>
        <p className="mt-1 text-xs text-mealy-gray">{error?.message}</p>
        {onRetry ? (
          <button
            onClick={onRetry}
            className="mt-4 text-sm rounded-lg border px-3 py-2 flex items-center gap-1 mx-auto text-mealy-text bg-mealy-gray border-mealy-border-green hover:bg-mealy-button-hover"
          >
            <IconRefresh size={16} stroke={iconStroke} /> Retry
          </button>
        ) : null}
      </div>
    );
  }

  if (isEmpty) {
    return (
      <div className="mt-10 rounded-2xl border border-dashed border-mealy-border-green p-12 text-center">
        <IconInbox size={42} stroke={iconStroke} className="mx-auto text-mealy-gray" />
        <p className="mt-4 text-mealy-text">{emptyText}</p>
      </div>
    );
  }

  return children;
}
