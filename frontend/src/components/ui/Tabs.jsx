import React, { useRef } from "react";
import { clsx } from "clsx";

/**
 * An accessible tab list.
 *
 * The arrow keys move between the tabs, `Home` and `End` jump to the first
 * and the last one — the behaviour the ARIA authoring practices ask for.
 *
 * ```jsx
 * <Tabs
 *   tabs={[{ id: "all", label: "All" }, { id: "open", label: "Open", count: 3 }]}
 *   active={tab}
 *   onChange={setTab}
 * />
 * ```
 */
export default function Tabs({ tabs = [], active, onChange, className, variant = "pill" }) {
  const listRef = useRef(null);

  const focusTab = (index) => {
    const buttons = listRef.current?.querySelectorAll('[role="tab"]');
    if (!buttons || buttons.length === 0) return;
    const bounded = (index + buttons.length) % buttons.length;
    buttons[bounded]?.focus();
  };

  const onKeyDown = (event, index) => {
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      event.preventDefault();
      focusTab(index + 1);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      event.preventDefault();
      focusTab(index - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      focusTab(0);
    } else if (event.key === "End") {
      event.preventDefault();
      focusTab(tabs.length - 1);
    }
  };

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-orientation="horizontal"
      className={clsx(
        "flex items-center gap-1 overflow-x-auto",
        variant === "pill"
          ? "rounded-xl bg-mealy-bg-gray p-1"
          : "flex-wrap gap-4 border-b border-mealy-border-green",
        className
      )}
    >
      {tabs.map((tab, index) => {
        const isActive = tab.id === active;

        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`tab-${tab.id}`}
            aria-selected={isActive}
            aria-controls={tab.panelId || `tabpanel-${tab.id}`}
            tabIndex={isActive ? 0 : -1}
            onClick={() => onChange && onChange(tab.id)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={clsx(
              "inline-flex items-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-mealy-green",
              variant === "pill"
                ? isActive
                  ? "bg-background text-foreground shadow-sm"
                  : "text-mealy-text hover:text-foreground"
                : isActive
                  ? "-mb-px border-b-2 border-mealy-green text-mealy-green"
                  : "text-mealy-text hover:text-foreground"
            )}
          >
            {tab.icon}
            {tab.label}
            {tab.count !== undefined && tab.count !== null ? (
              <span
                className={clsx(
                  "rounded-full px-1.5 py-0.5 text-[10px] font-bold",
                  isActive ? "bg-mealy-green-10 text-mealy-green" : "bg-mealy-bg-gray text-mealy-text"
                )}
              >
                {tab.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/**
 * The panel of a tab.
 */
export function TabPanel({ id, active, children, className }) {
  if (!active) return null;

  return (
    <div
      role="tabpanel"
      id={`tabpanel-${id}`}
      aria-labelledby={`tab-${id}`}
      tabIndex={0}
      className={clsx("mt-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-mealy-green", className)}
    >
      {children}
    </div>
  );
}
