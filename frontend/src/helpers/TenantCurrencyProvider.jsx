import React, { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import { getStoreSettings } from "../controllers/settings.controller";
import {
  DEFAULT_CURRENCY,
  getTenantCurrency,
  setTenantCurrency,
  subscribeTenantCurrency,
} from "./tenantCurrency";

const TenantCurrencyContext = createContext(DEFAULT_CURRENCY);

/**
 * Subscribe to the currency of the tenant.
 *
 * @returns {string} The ISO 4217 currency code.
 */
export function useTenantCurrency() {
  const fromContext = useContext(TenantCurrencyContext);
  const fromStore = useSyncExternalStore(
    subscribeTenantCurrency,
    getTenantCurrency,
    () => DEFAULT_CURRENCY
  );

  return fromContext || fromStore || DEFAULT_CURRENCY;
}

/**
 * Publish the currency of the tenant to the whole application.
 *
 * The provider reads the store settings once and keeps the currency in the
 * shared store, so `<Money />` cells never trigger a request of their own.
 */
export function TenantCurrencyProvider({ children }) {
  useEffect(() => {
    let cancelled = false;

    getStoreSettings()
      .then((res) => {
        if (cancelled) return;
        const payload = res?.data?.data || res?.data?.storeSettings || res?.data || null;
        if (payload?.currency) setTenantCurrency(payload.currency);
      })
      .catch(() => {
        /* the default currency is good enough until the settings load */
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const currency = useSyncExternalStore(
    subscribeTenantCurrency,
    getTenantCurrency,
    () => DEFAULT_CURRENCY
  );
  const value = useMemo(() => currency, [currency]);

  return <TenantCurrencyContext.Provider value={value}>{children}</TenantCurrencyContext.Provider>;
}

export default TenantCurrencyProvider;
