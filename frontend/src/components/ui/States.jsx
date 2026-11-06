import React from "react";
import { clsx } from "clsx";
import { IconAlertTriangle, IconInbox, IconRefresh } from "@tabler/icons-react";
import { iconStroke } from "../../config/config";

/**
 * The three states every screen of the application needs.
 *
 * They are exported from one module so that every feature screen looks the
 * same — a big part of the definition of done.
 */

/**
 * A spinner with an optional label.
 */
export function LoadingState({ label = "Loading…", className, compact = false }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={clsx(
        "flex w-full flex-col items-center justify-center gap-3 text-restro-text",
        compact ? "py-6" : "py-16",
        className
      )}
    >
      <span className="loading loading-spinner loading-md text-restro-green" />
      <span className="text-sm">{label}</span>
    </div>
  );
}

/**
 * The "there is nothing here" state.
 */
export function EmptyState({
  title = "Nothing here yet",
  description = null,
  action = null,
  icon = null,
  className,
}) {
  return (
    <div
      className={clsx(
        "flex w-full flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-restro-border-green bg-background/40 px-4 py-12 text-center",
        className
      )}
    >
      {icon || <IconInbox className="text-restro-text opacity-50" size={40} stroke={iconStroke} />}
      <p className="text-base font-semibold text-foreground">{title}</p>
      {description ? <p className="max-w-md text-sm text-restro-text">{description}</p> : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}

/**
 * The "something went wrong" state.
 */
export function ErrorState({
  title = "Something went wrong",
  description = null,
  onRetry = null,
  retryLabel = "Retry",
  className,
}) {
  return (
    <div
      role="alert"
      className={clsx(
        "flex w-full flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-red-200 bg-red-50/60 px-4 py-12 text-center dark:border-red-900/50 dark:bg-red-950/20",
        className
      )}
    >
      <IconAlertTriangle className="text-red-500" size={40} stroke={iconStroke} />
      <p className="text-base font-semibold text-red-600 dark:text-red-400">{title}</p>
      {description ? <p className="max-w-md text-sm text-red-500/80">{description}</p> : null}
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="mt-3 inline-flex items-center gap-2 rounded-lg border border-red-300 bg-white px-4 py-2 text-sm font-semibold text-red-600 transition hover:bg-red-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400 dark:bg-transparent"
        >
          <IconRefresh size={16} stroke={iconStroke} />
          {retryLabel}
        </button>
      ) : null}
    </div>
  );
}

export default LoadingState;
