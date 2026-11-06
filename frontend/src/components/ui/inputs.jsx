import React, { useEffect, useMemo, useRef, useState } from "react";
import { clsx } from "clsx";
import { IconSearch, IconX } from "@tabler/icons-react";
import { iconStroke } from "../../config/config";
import { CURRENCIES } from "../../config/currencies.config";
import { formatMoney, parseMoney } from "../../helpers/tenantCurrency";
import { useTenantCurrency } from "../../helpers/TenantCurrencyProvider";

const BASE_INPUT =
  "w-full rounded-xl border border-restro-border-green bg-background px-3 py-2 text-sm text-foreground outline-none transition placeholder:text-restro-text focus:border-restro-green focus:ring-2 focus:ring-restro-green/30 disabled:opacity-60";

/**
 * A money input.
 *
 * The value is an integer in **minor units** — the same representation the
 * API uses — while the user types a plain amount.
 *
 * ```jsx
 * <CurrencyInput value={totalMinor} onChange={setTotalMinor} />
 * ```
 */
export function CurrencyInput({
  value,
  onChange,
  currency,
  onBlur,
  disabled = false,
  className,
  id,
  name,
  placeholder = "0.00",
  required = false,
  ariaLabel,
}) {
  const tenantCurrency = useTenantCurrency();
  const code = currency || tenantCurrency;
  const symbol = useMemo(
    () => CURRENCIES.find((entry) => entry.cc === code)?.symbol || code,
    [code]
  );

  const [text, setText] = useState(() => (value === null || value === undefined ? "" : String(Number(value) / 100)));

  useEffect(() => {
    setText(value === null || value === undefined ? "" : String(Number(value) / 100));
  }, [value]);

  const inputRef = useRef(null);

  const commit = (raw) => {
    const parsed = parseMoney(raw);
    if (onChange) onChange(parsed);
  };

  return (
    <div className={clsx("relative flex items-center", className)}>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute left-3 text-sm font-semibold text-restro-text"
      >
        {symbol}
      </span>
      <input
        ref={inputRef}
        id={id}
        name={name}
        type="text"
        inputMode="decimal"
        role="textbox"
        aria-label={ariaLabel || "Amount"}
        required={required}
        disabled={disabled}
        placeholder={placeholder}
        value={text}
        onChange={(event) => {
          const next = event.target.value.replace(/[^0-9.]/g, "");
          setText(next);
          commit(next);
        }}
        onBlur={(event) => {
          commit(event.target.value);
          if (onBlur) onBlur(event);
        }}
        className={clsx(BASE_INPUT, "pl-8 text-right tabular-nums")}
      />
    </div>
  );
}

/**
 * A quantity input with the usual +/- steppers.
 *
 * ```jsx
 * <QuantityInput value={qty} onChange={setQty} min={0} max={99} step={1} />
 * ```
 */
export function QuantityInput({
  value,
  onChange,
  min = 0,
  max = Infinity,
  step = 1,
  disabled = false,
  className,
  id,
  name,
  ariaLabel = "Quantity",
  allowDecimal = false,
}) {
  const current = Number(value);
  const safeCurrent = Number.isFinite(current) ? current : Number(min) || 0;

  const clamp = (next) => {
    let result = next;
    if (Number.isFinite(min)) result = Math.max(min, result);
    if (Number.isFinite(max)) result = Math.min(max, result);
    return allowDecimal ? result : Math.round(result);
  };

  const stepBy = (direction) => {
    const next = clamp(safeCurrent + direction * step);
    if (onChange) onChange(next);
  };

  return (
    <div className={clsx("flex items-center gap-1", className)}>
      <button
        type="button"
        aria-label="Decrease"
        disabled={disabled || safeCurrent <= min}
        onClick={() => stepBy(-1)}
        className="h-9 w-9 shrink-0 rounded-lg border border-restro-border-green bg-background text-lg font-bold leading-none text-restro-text transition hover:bg-restro-button-hover disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
      >
        −
      </button>
      <input
        id={id}
        name={name}
        type={allowDecimal ? "text" : "number"}
        inputMode={allowDecimal ? "decimal" : "numeric"}
        aria-label={ariaLabel}
        disabled={disabled}
        min={allowDecimal ? undefined : min}
        max={allowDecimal ? undefined : max}
        step={allowDecimal ? "any" : step}
        value={Number.isFinite(current) ? current : ""}
        onChange={(event) => {
          const next = Number(event.target.value);
          if (onChange) onChange(Number.isFinite(next) ? clamp(next) : min);
        }}
        className={clsx(BASE_INPUT, "text-center tabular-nums")}
      />
      <button
        type="button"
        aria-label="Increase"
        disabled={disabled || safeCurrent >= max}
        onClick={() => stepBy(1)}
        className="h-9 w-9 shrink-0 rounded-lg border border-restro-border-green bg-background text-lg font-bold leading-none text-restro-text transition hover:bg-restro-button-hover disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
      >
        +
      </button>
    </div>
  );
}

/**
 * A date (or date + time) input.
 *
 * ```jsx
 * <DateTimeInput value={date} onChange={setDate} type="date" />
 * ```
 */
export function DateTimeInput({
  value,
  onChange,
  type = "date",
  min,
  max,
  disabled = false,
  className,
  id,
  name,
  required = false,
  ariaLabel,
}) {
  return (
    <input
      id={id}
      name={name}
      type={type}
      aria-label={ariaLabel}
      required={required}
      disabled={disabled}
      min={min}
      max={max}
      value={value || ""}
      onChange={(event) => {
        if (onChange) onChange(event.target.value);
      }}
      className={clsx(BASE_INPUT, "text-foreground", className)}
    />
  );
}

/**
 * A select.
 *
 * ```jsx
 * <Select value={status} onChange={setStatus} options={[{value:"open",label:"Open"}]} />
 * ```
 */
export function Select({
  value,
  onChange,
  options = [],
  placeholder = null,
  disabled = false,
  className,
  id,
  name,
  required = false,
  ariaLabel,
}) {
  return (
    <select
      id={id}
      name={name}
      aria-label={ariaLabel}
      required={required}
      disabled={disabled}
      value={value === null || value === undefined ? "" : value}
      onChange={(event) => {
        if (onChange) onChange(event.target.value);
      }}
      className={clsx(BASE_INPUT, "appearance-none bg-background pr-8", className)}
    >
      {placeholder ? <option value="">{placeholder}</option> : null}
      {options.map((option) => {
        const optionValue = option.value ?? option.id ?? option.key;
        const optionLabel = option.label ?? option.title ?? optionValue;
        return (
          <option key={String(optionValue)} value={optionValue}>
            {optionLabel}
          </option>
        );
      })}
    </select>
  );
}

/**
 * A toggle switch.
 *
 * ```jsx
 * <Toggle label="Is bar station" checked={isBar} onChange={setIsBar} />
 * ```
 */
export function Toggle({ checked, onChange, label = null, description = null, disabled = false, className, id }) {
  return (
    <label
      className={clsx(
        "flex cursor-pointer items-start gap-3 rounded-xl border border-restro-border-green bg-background px-3 py-2.5 transition hover:bg-restro-bg-gray/40",
        disabled && "cursor-not-allowed opacity-60",
        className
      )}
    >
      <input
        id={id}
        type="checkbox"
        role="switch"
        disabled={disabled}
        checked={Boolean(checked)}
        onChange={(event) => {
          if (onChange) onChange(event.target.checked);
        }}
        className="toggle toggle-success mt-0.5 shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
      />
      {label || description ? (
        <span className="min-w-0">
          {label ? <span className="block text-sm font-semibold text-foreground">{label}</span> : null}
          {description ? <span className="block text-xs text-restro-text">{description}</span> : null}
        </span>
      ) : null}
    </label>
  );
}

/**
 * A search field with a clear button.
 *
 * ```jsx
 * <SearchInput value={query} onChange={setQuery} placeholder="Search suppliers…" />
 * ```
 */
export function SearchInput({
  value,
  onChange,
  placeholder = "Search…",
  className,
  disabled = false,
  ariaLabel = "Search",
  onClear = null,
  autoFocus = false,
}) {
  return (
    <div className={clsx("relative flex items-center", className)}>
      <IconSearch
        className="pointer-events-none absolute left-3 text-restro-text"
        size={18}
        stroke={iconStroke}
        aria-hidden="true"
      />
      <input
        type="search"
        role="searchbox"
        aria-label={ariaLabel}
        placeholder={placeholder}
        disabled={disabled}
        autoFocus={autoFocus}
        value={value || ""}
        onChange={(event) => {
          if (onChange) onChange(event.target.value);
        }}
        className={clsx(BASE_INPUT, "pl-10 pr-9")}
      />
      {value ? (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => {
            if (onChange) onChange("");
            if (onClear) onClear();
          }}
          className="absolute right-2 rounded-full p-1 text-restro-text transition hover:bg-restro-bg-gray focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
        >
          <IconX size={16} stroke={iconStroke} />
        </button>
      ) : null}
    </div>
  );
}

export { BASE_INPUT, formatMoney };
export default SearchInput;
