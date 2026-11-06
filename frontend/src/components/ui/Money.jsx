import React from "react";
import { clsx } from "clsx";
import { formatMoney } from "../../helpers/tenantCurrency";
import { useTenantCurrency } from "../../helpers/TenantCurrencyProvider";

/**
 * Render an amount of money.
 *
 * The amount is always an integer in **minor units** (paise / cents), which is
 * how the API transports money.
 *
 * ```jsx
 * <Money minor={order.total_minor} />
 * <Money minor={invoice.total_minor} currency="USD" className="font-bold" />
 * ```
 */
export default function Money({
  minor,
  amount,
  currency,
  className,
  showCurrency = false,
  options,
  title,
}) {
  const tenantCurrency = useTenantCurrency();
  const code = currency || tenantCurrency;
  const value = minor !== undefined && minor !== null ? minor : amount;

  return (
    <span className={clsx("tabular-nums whitespace-nowrap", className)} title={title}>
      {formatMoney(value, code, options)}
      {showCurrency ? (
        <span className="ml-1 text-[10px] uppercase text-restro-text">{code}</span>
      ) : null}
    </span>
  );
}
