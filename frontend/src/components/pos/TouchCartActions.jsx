import React from "react";
import { clsx } from "clsx";
import { IconMinus, IconPlus, IconTrash } from "@tabler/icons-react";
import { iconStroke } from "../../config/config";

/**
 * The touch actions of a cart line.
 *
 * On a touch screen the +/− buttons of the register are too small, so the
 * touch mode swaps them for large hit targets (48 px minimum, as the WCAG
 * "target size" recommendation asks for) and adds a swipe-free way to remove
 * a line.
 *
 * The buttons are real buttons: they are reachable with the keyboard and
 * announce what they do.
 *
 * ```jsx
 * <TouchCartActions
 *   quantity={item.quantity}
 *   onIncrease={() => add(item)}
 *   onDecrease={() => minus(item)}
 *   onRemove={() => remove(item)}
 * />
 * ```
 */
export default function TouchCartActions({
  quantity = 1,
  onIncrease = null,
  onDecrease = null,
  onRemove = null,
  increaseLabel = "Increase the quantity",
  decreaseLabel = "Decrease the quantity",
  removeLabel = "Remove the item",
  size = "md",
  className,
}) {
  const buttonClass = clsx(
    "flex items-center justify-center rounded-xl border border-restro-border-green bg-background font-bold text-foreground transition",
    "focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green",
    "motion-reduce:transition-none",
    size === "lg" ? "h-14 w-14 text-2xl" : "h-11 w-11 text-xl",
    "hover:bg-restro-button-hover active:scale-95"
  );

  return (
    <div className={clsx("flex items-center gap-2", className)}>
      {onDecrease ? (
        <button type="button" onClick={onDecrease} aria-label={decreaseLabel} className={buttonClass}>
          <IconMinus size={size === "lg" ? 24 : 20} stroke={iconStroke} aria-hidden="true" />
        </button>
      ) : null}

      <span
        aria-live="polite"
        aria-label={`${quantity}`}
        className={clsx(
          "min-w-[3rem] text-center font-bold tabular-nums text-foreground",
          size === "lg" ? "text-2xl" : "text-lg"
        )}
      >
        {quantity}
      </span>

      {onIncrease ? (
        <button type="button" onClick={onIncrease} aria-label={increaseLabel} className={buttonClass}>
          <IconPlus size={size === "lg" ? 24 : 20} stroke={iconStroke} aria-hidden="true" />
        </button>
      ) : null}

      {onRemove ? (
        <button
          type="button"
          onClick={onRemove}
          aria-label={removeLabel}
          className={clsx(
            "flex items-center justify-center rounded-xl border border-restro-border-green bg-background text-restro-red transition",
            "focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green",
            "motion-reduce:transition-none",
            size === "lg" ? "h-14 w-14" : "h-11 w-11",
            "hover:bg-restro-button-hover active:scale-95"
          )}
        >
          <IconTrash size={size === "lg" ? 22 : 18} stroke={iconStroke} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
