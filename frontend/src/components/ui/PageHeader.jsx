import React from "react";
import { clsx } from "clsx";
import { IconChevronRight } from "@tabler/icons-react";
import { iconStroke } from "../../config/config";

/**
 * The header of a screen: a title, an optional description and a set of
 * actions (usually buttons on the right).
 *
 * ```jsx
 * <PageHeader title="Suppliers" description="Your vendors" actions={<button/>} />
 * ```
 */
export default function PageHeader({
  title,
  description = null,
  eyebrow = null,
  actions = null,
  breadcrumbs = null,
  icon = null,
  className,
  children,
}) {
  return (
    <header className={clsx("mb-6 flex flex-col gap-4 md:flex-row md:items-start md:justify-between", className)}>
      <div className="min-w-0">
        {breadcrumbs ? (
          <nav aria-label="Breadcrumb" className="mb-1 flex flex-wrap items-center gap-1 text-xs text-restro-text">
            {breadcrumbs.map((crumb, index) => (
              <React.Fragment key={`${crumb.label}-${index}`}>
                {index > 0 ? <IconChevronRight size={12} stroke={iconStroke} aria-hidden="true" /> : null}
                {crumb.to ? (
                  <a href={crumb.to} className="hover:text-restro-green hover:underline">
                    {crumb.label}
                  </a>
                ) : (
                  <span className="text-restro-text">{crumb.label}</span>
                )}
              </React.Fragment>
            ))}
          </nav>
        ) : null}

        <div className="flex items-center gap-3">
          {icon ? (
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-restro-green-10 text-restro-green">
              {icon}
            </span>
          ) : null}
          <div className="min-w-0">
            {eyebrow ? (
              <p className="text-xs font-bold uppercase tracking-wider text-restro-green">{eyebrow}</p>
            ) : null}
            <h1 className="truncate text-2xl font-extrabold tracking-tight text-foreground md:text-3xl">
              {title}
            </h1>
          </div>
        </div>

        {description ? <p className="mt-2 text-sm text-restro-text">{description}</p> : null}
        {children}
      </div>

      {actions ? <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div> : null}
    </header>
  );
}
