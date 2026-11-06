import React from "react";
import { clsx } from "clsx";
import { IconClock, IconToolsKitchen2 } from "@tabler/icons-react";
import { iconStroke } from "../../config/config";

/**
 * The menu picker.
 *
 * A tenant can publish several menus (breakfast, lunch, dinner, takeaway).
 * Only the menus that are served RIGHT NOW are offered; the others are shown
 * greyed out with the reason why, so the staff always knows what the guest
 * can order.
 *
 * ```jsx
 * <MenuPicker menus={menus} value={menuId} onChange={setMenuId} />
 * ```
 */
export default function MenuPicker({
  menus = [],
  value = null,
  onChange = null,
  allLabel = "All",
  onSelectAll = null,
  className,
}) {
  if (!menus.length) return null;

  return (
    <div
      role="group"
      aria-label="Menus"
      className={clsx("flex items-center gap-2 overflow-x-auto", className)}
    >
      {onSelectAll ? (
        <button
          type="button"
          onClick={onSelectAll}
          aria-pressed={value === null}
          className={clsx(
            "shrink-0 rounded-xl border px-3 py-2 text-sm font-semibold transition",
            "focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green",
            "motion-reduce:transition-none",
            value === null
              ? "border-restro-green bg-restro-green text-white"
              : "border-restro-border-green bg-background text-restro-text hover:bg-restro-button-hover"
          )}
        >
          {allLabel}
        </button>
      ) : null}

      {menus.map((menu) => {
        const isActive = Number(menu.id) === Number(value);

        return (
          <button
            key={menu.id}
            type="button"
            onClick={() => onChange && onChange(menu.id)}
            aria-pressed={isActive}
            title={menu.description || undefined}
            className={clsx(
              "flex shrink-0 items-center gap-2 rounded-xl border px-3 py-2 text-sm font-semibold transition",
              "focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green",
              "motion-reduce:transition-none",
              isActive
                ? "border-restro-green bg-restro-green text-white"
                : "border-restro-border-green bg-background text-restro-text hover:bg-restro-button-hover"
            )}
          >
            <IconToolsKitchen2 size={16} stroke={iconStroke} aria-hidden="true" />
            <span>{menu.name}</span>
            {menu.available_from || menu.available_to ? (
              <span className="flex items-center gap-1 text-xs font-normal opacity-80">
                <IconClock size={12} stroke={iconStroke} aria-hidden="true" />
                {String(menu.available_from || "").slice(0, 5)}
                {menu.available_to ? ` – ${String(menu.available_to).slice(0, 5)}` : ""}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
