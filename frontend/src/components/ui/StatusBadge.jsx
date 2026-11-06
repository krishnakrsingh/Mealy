import React from "react";
import { clsx } from "clsx";
import { getStatusMeta, humanizeStatus } from "./statusMap";

/**
 * A domain aware status badge.
 *
 * ```jsx
 * <StatusBadge domain="order" status={order.status} />
 * <StatusBadge domain="payment" status="refunded" size="lg" />
 * ```
 *
 * The colour and the label come from `statusMap.js`, so the same status always
 * looks the same across the whole application.
 */
export default function StatusBadge({
  domain = "generic",
  status,
  label,
  tone,
  size = "sm",
  className,
  dot = false,
  title,
}) {
  const meta = getStatusMeta(domain, status);
  const text = label ?? meta.label ?? humanizeStatus(status);

  const sizeClass =
    size === "lg"
      ? "px-3 py-1 text-xs"
      : size === "xs"
        ? "px-1.5 py-0 text-[10px]"
        : "px-2 py-0.5 text-[11px]";

  const dotClass =
    tone === "success"
      ? "bg-emerald-500"
      : tone === "error"
        ? "bg-red-500"
        : tone === "warning"
          ? "bg-amber-500"
          : tone === "info"
            ? "bg-sky-500"
            : tone === "accent"
              ? "bg-restro-green"
              : "bg-gray-400";

  return (
    <span
      title={title}
      className={clsx(
        "inline-flex items-center gap-1.5 rounded-full font-semibold whitespace-nowrap",
        sizeClass,
        meta.tone === "neutral"
          ? "bg-restro-bg-gray text-restro-text"
          : meta.tone === "success"
            ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
            : meta.tone === "error"
              ? "bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300"
              : meta.tone === "warning"
                ? "bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300"
                : meta.tone === "info"
                  ? "bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300"
                  : meta.tone === "accent"
                    ? "bg-restro-green-10 text-restro-green"
                    : "bg-restro-bg-gray text-restro-text",
        className
      )}
    >
      {dot ? <span className={clsx("h-1.5 w-1.5 rounded-full", dotClass)} aria-hidden="true" /> : null}
      {text}
    </span>
  );
}
