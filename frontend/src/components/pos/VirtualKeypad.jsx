import React, { useCallback, useMemo, useRef, useState } from "react";
import { clsx } from "clsx";
import { IconBackspace, IconCheck } from "@tabler/icons-react";
import { iconStroke } from "../../config/config";

/**
 * The virtual numeric keypad.
 *
 * A touch screen has no physical keyboard, so the quantity, the price and the
 * discount of a line are typed on this keypad. It is also completely usable
 * with a keyboard:
 *
 *   - the keypad is ONE tab stop (roving tabindex),
 *   - the arrow keys move the focus from key to key,
 *   - `Enter` / `Space` press the focused key (they are real buttons),
 *   - the digits, the decimal point and the backspace can be typed directly
 *     into the display, which is a real input.
 *
 * ```jsx
 * <VirtualKeypad value={quantity} onChange={setQuantity} onSubmit={confirm} />
 * ```
 */

/** The keys of the keypad, in the order they are rendered. */
const KEYS = [
  { id: "1", label: "1", type: "digit" },
  { id: "2", label: "2", type: "digit" },
  { id: "3", label: "3", type: "digit" },
  { id: "4", label: "4", type: "digit" },
  { id: "5", label: "5", type: "digit" },
  { id: "6", label: "6", type: "digit" },
  { id: "7", label: "7", type: "digit" },
  { id: "8", label: "8", type: "digit" },
  { id: "9", label: "9", type: "digit" },
  { id: "clear", label: "C", type: "clear", ariaLabel: "Clear" },
  { id: "0", label: "0", type: "digit" },
  { id: "00", label: "00", type: "digit" },
  { id: "backspace", label: "⌫", type: "backspace", ariaLabel: "Backspace" },
  { id: ".", label: ".", type: "dot" },
  { id: "minus", label: "−", type: "minus", ariaLabel: "Minus" },
  { id: "submit", label: "✓", type: "submit", ariaLabel: "Apply" },
];

const COLUMNS = 3;

/**
 * Apply a key to the current value.
 *
 * @param {string} value
 * @param {string} type one of digit | dot | minus | clear | backspace
 * @param {{maxLength?:number, allowDecimal?:boolean, allowNegative?:boolean}} options
 * @returns {string}
 */
export function applyKey(value, type, options = {}) {
  const { maxLength = 12, allowDecimal = true, allowNegative = false } = options;
  const current = value === undefined || value === null ? "" : String(value);

  if (type === "clear") return "";
  if (type === "backspace") return current.slice(0, -1);

  if (type === "minus") {
    if (!allowNegative) return current;
    return current.startsWith("-") ? current.slice(1) : `-${current}`;
  }

  if (type === "dot") {
    if (!allowDecimal) return current;
    if (current.includes(".")) return current;
    return current === "" || current === "-" ? `${current}0.` : `${current}.`;
  }

  // A digit: it replaces a pending zero, and it never starts a second number.
  const next = current === "0" ? "" : current;
  const candidate = `${next}${type}`;
  if (candidate.replace("-", "").length > maxLength) return current;
  if (candidate === "-" || candidate === "-0") return candidate;
  return candidate;
}

/**
 * The numeric keypad.
 *
 * @param {object} props
 * @param {string} props.value the current value
 * @param {(value:string)=>void} props.onChange called with the new value
 * @param {()=>void} [props.onSubmit] called when the "apply" key is pressed
 * @param {string} [props.label] the accessible name of the keypad
 * @param {boolean} [props.allowDecimal]
 * @param {boolean} [props.allowNegative]
 * @param {boolean} [props.disabled]
 * @param {string} [props.className]
 */
export default function VirtualKeypad({
  value = "",
  onChange,
  onSubmit = null,
  label = "Numeric keypad",
  allowDecimal = true,
  allowNegative = false,
  disabled = false,
  size = "md",
  className,
}) {
  const [focusIndex, setFocusIndex] = useState(0);
  const keyRefs = useRef([]);

  const options = useMemo(
    () => ({ allowDecimal, allowNegative }),
    [allowDecimal, allowNegative]
  );

  const press = useCallback(
    (key) => {
      if (disabled) return;
      if (key.type === "submit") {
        if (onSubmit) onSubmit(value);
        return;
      }
      onChange(applyKey(value, key.type, options));
    },
    [disabled, onChange, onSubmit, options, value]
  );

  const focusKey = useCallback((index) => {
    const bounded = (index + KEYS.length) % KEYS.length;
    setFocusIndex(bounded);
    keyRefs.current[bounded]?.focus();
  }, []);

  const onKeyDown = useCallback(
    (event, index) => {
      const { key } = event;

      if (key === "ArrowRight") {
        event.preventDefault();
        focusKey(index + 1);
      } else if (key === "ArrowLeft") {
        event.preventDefault();
        focusKey(index - 1);
      } else if (key === "ArrowDown") {
        event.preventDefault();
        focusKey(index + COLUMNS);
      } else if (key === "ArrowUp") {
        event.preventDefault();
        focusKey(index - COLUMNS);
      } else if (key === "Home") {
        event.preventDefault();
        focusKey(0);
      } else if (key === "End") {
        event.preventDefault();
        focusKey(KEYS.length - 1);
      }
    },
    [focusKey]
  );

  const keyClass = clsx(
    "flex items-center justify-center rounded-xl border border-restro-border-green bg-background font-bold text-foreground transition",
    "focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green focus-visible:ring-offset-1",
    "motion-reduce:transition-none",
    size === "lg" ? "h-16 text-2xl" : "h-12 text-lg",
    disabled ? "cursor-not-allowed opacity-50" : "hover:bg-restro-button-hover active:scale-95"
  );

  return (
    <div className={clsx("flex w-full flex-col gap-3", className)}>
      <label className="sr-only" htmlFor="virtual-keypad-display">
        {label}
      </label>
      <input
        id="virtual-keypad-display"
        type="text"
        inputMode="decimal"
        autoComplete="off"
        readOnly={disabled}
        value={value}
        onChange={(event) => onChange(event.target.value.replace(/[^0-9.\-]/g, ""))}
        className="w-full rounded-xl border border-restro-border-green bg-background px-4 py-3 text-right text-2xl font-bold tabular-nums text-foreground outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
      />

      <div
        role="group"
        aria-label={label}
        className="grid grid-cols-3 gap-2"
      >
        {KEYS.map((key, index) => (
          <button
            key={key.id}
            type="button"
            ref={(element) => {
              keyRefs.current[index] = element;
            }}
            tabIndex={index === focusIndex ? 0 : -1}
            disabled={disabled}
            aria-label={key.ariaLabel || key.label}
            onFocus={() => setFocusIndex(index)}
            onKeyDown={(event) => onKeyDown(event, index)}
            onClick={() => {
              setFocusIndex(index);
              press(key);
            }}
            className={clsx(
              keyClass,
              key.type === "submit" && "bg-restro-green text-white hover:bg-restro-green-button-hover",
              key.type === "backspace" && "text-restro-red"
            )}
          >
            {key.type === "backspace" ? (
              <IconBackspace size={20} stroke={iconStroke} aria-hidden="true" />
            ) : null}
            {key.type === "submit" ? (
              <IconCheck size={22} stroke={iconStroke} aria-hidden="true" />
            ) : null}
            {key.type === "digit" || key.type === "dot" || key.type === "minus" || key.type === "clear" ? (
              key.label
            ) : null}
          </button>
        ))}
      </div>
    </div>
  );
}
