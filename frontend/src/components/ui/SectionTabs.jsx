import React from "react";
import { Link, useLocation } from "react-router-dom";
import clsx from "clsx";

/**
 * Compact horizontal tab strip used to unify related screens into one calm
 * product workspace (Tables, Loyalty, Delivery, Ask Mealy AI) while keeping
 * every deep-link URL working.
 */
export default function SectionTabs({ tabs = [], className = "" }) {
  const { pathname } = useLocation();
  if (!tabs.length) return null;

  return (
    <div
      className={clsx(
        "flex items-center gap-1.5 overflow-x-auto border-b border-mealy-border-green pb-2 mb-5",
        className
      )}
    >
      {tabs.map((tab) => {
        const active = tab.exact
          ? pathname === tab.to
          : pathname === tab.to || pathname.startsWith(`${tab.to}/`);
        return (
          <Link
            key={tab.to}
            to={tab.to}
            className={clsx(
              "shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium transition whitespace-nowrap",
              active
                ? "bg-mealy-green text-white shadow-sm"
                : "text-mealy-text hover:bg-mealy-button-hover hover:text-foreground"
            )}
          >
            {tab.label}
          </Link>
        );
      })}
    </div>
  );
}
