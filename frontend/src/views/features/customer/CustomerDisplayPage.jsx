/**
 * The customer-facing display (CFD).
 *
 * A read-only screen for the counter: the orders that are being prepared, the
 * orders that are ready and the tokens that were just called.
 *
 * The screen shows the token number, the state and the elapsed time — never a
 * price, never a customer name. The backend already reduced the payload, so
 * there is nothing to hide here.
 *
 * `?chrome=0` hides every frame (the screen is embedded in a TV browser).
 */

import React, { useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import QRCode from "qrcode";
import { useCustomerTranslation } from "../../../i18n/features/customer";
import { useDisplayBoard } from "./api";

/** How often the board refreshes itself (ms). */
const REFRESH_INTERVAL = 5000;

/** After this many empty refreshes the screen switches to the attract mode. */
const ATTRACT_AFTER_EMPTY_POLLS = 6;

/**
 * The board of one outlet.
 */
export default function CustomerDisplayPage({ outletId: outletIdProp }) {
  const { t } = useCustomerTranslation();
  const params = useParams();
  const [searchParams] = useSearchParams();

  const outletId = Number(outletIdProp || params.outletId) || null;
  const hideChrome = searchParams.get("chrome") === "0";
  const menuUrl = searchParams.get("menu_url") || null;

  const { data: board, error, mutate } = useDisplayBoard(outletId, {
    refreshInterval: REFRESH_INTERVAL,
    menu_url: menuUrl || undefined,
  });

  const [emptyPolls, setEmptyPolls] = useState(0);
  const [qrDataUrl, setQrDataUrl] = useState(null);
  const [now, setNow] = useState(() => new Date());

  // The clock ticks on its own, the board refreshes on its own.
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const orders = board?.orders || { in_preparation: [], ready: [] };
  const nowServing = board?.now_serving || [];

  const isEmpty =
    orders.in_preparation.length === 0 && orders.ready.length === 0 && nowServing.length === 0;

  useEffect(() => {
    setEmptyPolls((current) => (isEmpty ? current + 1 : 0));
  }, [isEmpty, board]);

  const target = useMemo(
    () => menuUrl || board?.menu_url || (typeof window !== "undefined" ? window.location.href : ""),
    [menuUrl, board]
  );

  useEffect(() => {
    if (!target) return;
    QRCode.toDataURL(target, { width: 480, margin: 1 })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(null));
  }, [target]);

  const attractMode = emptyPolls >= ATTRACT_AFTER_EMPTY_POLLS;

  const frame = hideChrome ? "p-0" : "p-6";

  return (
    <div className={`min-h-screen bg-base-100 text-restro-text ${frame}`}>
      <header className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          {board?.brand?.logo_url ? (
            <img
              src={board.brand.logo_url}
              alt={board.brand.name || ""}
              className="h-12 w-12 object-contain"
            />
          ) : null}
          <div>
            <p className="text-2xl font-light">{board?.brand?.name || ""}</p>
            {board?.outlet?.name ? (
              <p className="text-sm text-restro-gray">{board.outlet.name}</p>
            ) : null}
          </div>
        </div>

        <div className="text-right">
          <p className="text-5xl font-light tabular-nums">
            {now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
          </p>
        </div>
      </header>

      {error ? (
        <p className="mt-10 text-center text-restro-gray">{t("customer.common.loading_failed")}</p>
      ) : null}

      {attractMode ? (
        <section className="mt-16 flex flex-col items-center justify-center text-center">
          <p className="text-4xl font-light">{board?.brand?.name || ""}</p>
          <p className="mt-2 text-lg text-restro-gray">{t("customer.display.scan_to_order")}</p>
          {qrDataUrl ? (
            <img src={qrDataUrl} alt={t("customer.display.scan_to_order")} className="mt-6 h-64 w-64" />
          ) : null}
        </section>
      ) : (
        <section className="mt-8 grid gap-6 lg:grid-cols-2">
          <div>
            <h2 className="text-xl text-restro-gray">{t("customer.display.in_preparation")}</h2>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
              {orders.in_preparation.map((order) => (
                <div
                  key={`prep-${order.token}`}
                  className="rounded-2xl border border-restro-border-green bg-restro-card-bg p-5 text-center"
                >
                  <p className="text-4xl font-light tabular-nums">{order.token}</p>
                  <p className="mt-1 text-xs text-restro-gray">
                    {order.elapsed_minutes} {t("customer.display.elapsed")}
                  </p>
                </div>
              ))}
              {orders.in_preparation.length === 0 ? (
                <p className="text-sm text-restro-gray">{t("customer.display.no_orders")}</p>
              ) : null}
            </div>
          </div>

          <div>
            <h2 className="text-xl text-restro-gray">{t("customer.display.ready")}</h2>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
              {orders.ready.map((order) => (
                <div
                  key={`ready-${order.token}`}
                  className="rounded-2xl border border-restro-green bg-restro-green text-white p-5 text-center"
                >
                  <p className="text-4xl font-light tabular-nums">{order.token}</p>
                  <p className="mt-1 text-xs opacity-80">
                    {order.elapsed_minutes} {t("customer.display.elapsed")}
                  </p>
                </div>
              ))}
              {orders.ready.length === 0 ? (
                <p className="text-sm text-restro-gray">{t("customer.display.no_orders")}</p>
              ) : null}
            </div>

            {nowServing.length ? (
              <div className="mt-8">
                <h2 className="text-xl text-restro-gray">{t("customer.display.now_serving")}</h2>
                <div className="mt-3 flex flex-wrap gap-3">
                  {nowServing.map((entry) => (
                    <div
                      key={`serving-${entry.token}`}
                      className="rounded-2xl border border-restro-border-green bg-restro-card-bg px-6 py-4 text-center"
                    >
                      <p className="text-3xl font-light tabular-nums">{entry.token}</p>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </section>
      )}

      {!hideChrome ? (
        <footer className="mt-10 flex items-center justify-between text-xs text-restro-gray">
          <span>{t("customer.display.scan_to_order")}</span>
          {qrDataUrl ? (
            <img src={qrDataUrl} alt={t("customer.display.scan_to_order")} className="h-16 w-16" />
          ) : null}
        </footer>
      ) : null}
    </div>
  );
}
