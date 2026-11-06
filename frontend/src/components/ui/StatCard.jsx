import React from "react";
import { clsx } from "clsx";
import { IconTrendingDown, IconTrendingUp } from "@tabler/icons-react";
import { iconStroke } from "../../config/config";

/**
 * A single number of a dashboard, with an optional trend.
 *
 * ```jsx
 * <StatCard label="Revenue" value={<Money minor={total} />} icon={IconCash} trend={12.4} />
 * ```
 */
export default function StatCard({
  label,
  value,
  icon: Icon = null,
  iconColor = "#70B56A",
  trend = null,
  trendLabel = null,
  hint = null,
  onClick = null,
  className,
}) {
  const hasTrend = trend !== null && trend !== undefined && Number.isFinite(Number(trend));
  const isPositive = hasTrend && Number(trend) > 0;
  const isNeutral = hasTrend && Number(trend) === 0;

  const Wrapper = onClick ? "button" : "div";

  return (
    <Wrapper
      type={onClick ? "button" : undefined}
      onClick={onClick || undefined}
      className={clsx(
        "group relative flex w-full overflow-hidden rounded-2xl border border-restro-border-green bg-background p-5 text-left transition",
        onClick && "hover:-translate-y-0.5 hover:border-restro-green hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green",
        className
      )}
    >
      <div className="flex w-full items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-restro-text">{label}</p>
          <div className="mt-2 text-2xl font-extrabold tracking-tight text-foreground">{value}</div>

          {hasTrend ? (
            <div className="mt-2 flex items-center gap-1.5">
              <span
                className={clsx(
                  "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold",
                  isNeutral
                    ? "bg-restro-bg-gray text-restro-text"
                    : isPositive
                      ? "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/30 dark:text-emerald-400"
                      : "bg-red-50 text-red-500 dark:bg-red-950/30 dark:text-red-400"
                )}
              >
                {isNeutral ? null : isPositive ? (
                  <IconTrendingUp size={12} stroke={2} />
                ) : (
                  <IconTrendingDown size={12} stroke={2} />
                )}
                {Number(trend) > 0 ? "+" : ""}
                {Number(trend).toFixed(1)}%
              </span>
              {trendLabel ? <span className="text-[11px] text-restro-text">{trendLabel}</span> : null}
            </div>
          ) : null}

          {hint ? <p className="mt-2 text-xs text-restro-text">{hint}</p> : null}
        </div>

        {Icon ? (
          <span
            aria-hidden="true"
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl"
            style={{ backgroundColor: `${iconColor}15`, color: iconColor }}
          >
            <Icon size={24} stroke={iconStroke} />
          </span>
        ) : null}
      </div>
    </Wrapper>
  );
}
