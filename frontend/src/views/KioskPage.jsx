/**
 * Kiosk mode — the self service screen.
 *
 * The screen shows the menu, lets the guest build a cart, enter the table (or
 * the booking) reference and pay. It has NO staff navigation: the guest only
 * sees what a customer may see.
 *
 * SECURITY
 * --------
 * - The screen is bound to a short lived session token; when it expires the
 *   guest gets a fresh session.
 * - The screen resets itself after a short inactivity timeout, so the next
 *   guest never sees the cart of the previous one.
 * - The server prices the cart: the screen never decides what a dish costs.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { IconMinus, IconPlus, IconShoppingBag, IconTrash } from "@tabler/icons-react";
import { iconStroke } from "../config/config";
import toast from "react-hot-toast";
import {
  endKioskSession,
  openKioskSession,
  placeKioskOrder,
  quoteKioskCart,
} from "./features/channels/api";
import VirtualKeypad from "../components/pos/VirtualKeypad";
import { applyPaletteToCssVars } from "../components/pos/brandPalette";
import { useChannelsTranslation } from "../i18n/features/channels";

/**
 * The kiosk screen.
 *
 * @param {object} props
 * @param {string} [props.code] the public code of the screen (overrides the URL)
 */
export default function KioskPage({ code = null, embedded = false }) {
  const { t } = useChannelsTranslation();
  const [params] = useSearchParams();
  const kioskCode = code || params.get("code") || "";

  const [session, setSession] = useState(null);
  const [payload, setPayload] = useState(null);
  const [cart, setCart] = useState([]);
  const [totals, setTotals] = useState(null);
  const [category, setCategory] = useState("all");
  const [search, setSearch] = useState("");
  const [tableRef, setTableRef] = useState("");
  const [paymentType, setPaymentType] = useState(null);
  const [keypad, setKeypad] = useState(null);
  const [status, setStatus] = useState("loading");
  const [error, setError] = useState(null);

  const idleTimer = useRef(null);

  const config = payload?.config || {};
  const idleTimeout = Math.max(15, Number(config.idle_timeout_seconds) || 90);

  const branding = payload?.branding?.palette || null;
  const menus = payload?.menus || [];
  const items = payload?.menuItems || [];
  const paymentTypes = payload?.paymentTypes || [];

  // The brand palette also lands in the `--brand-*` CSS variables (18.7).
  useEffect(() => {
    applyPaletteToCssVars(branding);
  }, [branding]);

  /* ---------------------------------------------------------------------- */
  /* The session                                                              */
  /* ---------------------------------------------------------------------- */

  const start = useCallback(async () => {
    if (!kioskCode) {
      setError("missing-code");
      setStatus("error");
      return;
    }

    setStatus("loading");
    try {
      const opened = await openKioskSession(kioskCode, "kiosk-screen");
      setSession(opened.session);
      setPayload(opened);
      setCart([]);
      setTotals(null);
      setStatus("ready");
    } catch (err) {
      console.error(err);
      setError(err);
      setStatus("error");
    }
  }, [kioskCode]);

  useEffect(() => {
    start();
  }, [start]);

  /* ---------------------------------------------------------------------- */
  /* The inactivity timeout                                                   */
  /* ---------------------------------------------------------------------- */

  const resetScreen = useCallback(async () => {
    if (session?.kiosk_token) {
      try {
        await endKioskSession(session.kiosk_token, kioskCode);
      } catch (err) {
        console.error(err);
      }
    }
    setCart([]);
    setTotals(null);
    setTableRef("");
    setPaymentType(null);
    await start();
  }, [kioskCode, session, start]);

  useEffect(() => {
    if (status !== "ready") return undefined;

    const arm = () => {
      if (idleTimer.current) clearTimeout(idleTimer.current);
      idleTimer.current = setTimeout(() => {
        resetScreen();
      }, idleTimeout * 1000);
    };

    arm();

    const onActivity = () => arm();
    window.addEventListener("pointerdown", onActivity);
    window.addEventListener("keydown", onActivity);

    return () => {
      if (idleTimer.current) clearTimeout(idleTimer.current);
      window.removeEventListener("pointerdown", onActivity);
      window.removeEventListener("keydown", onActivity);
    };
  }, [idleTimeout, resetScreen, status]);

  /* ---------------------------------------------------------------------- */
  /* The cart                                                                 */
  /* ---------------------------------------------------------------------- */

  const refreshTotals = useCallback(
    async (lines) => {
      if (!session?.kiosk_token || !lines.length) {
        setTotals(null);
        return;
      }
      try {
        const quote = await quoteKioskCart(session.kiosk_token, kioskCode, lines);
        setTotals(quote.totals || null);
      } catch (err) {
        console.error(err);
      }
    },
    [kioskCode, session]
  );

  const addItem = (item) => {
    const line = {
      item_id: Number(item.menu_item_id ?? item.id),
      variant_id: null,
      addon_ids: [],
      quantity: 1,
      notes: null,
      title: item.title,
      price: Number(item.price || 0),
    };

    const existing = cart.findIndex(
      (entry) =>
        entry.item_id === line.item_id &&
        !entry.variant_id &&
        !entry.addon_ids.length &&
        !entry.notes
    );

    const next =
      existing >= 0
        ? cart.map((entry, index) =>
            index === existing ? { ...entry, quantity: entry.quantity + 1 } : entry
          )
        : [...cart, line];

    setCart(next);
    refreshTotals(next);
  };

  const changeQuantity = (index, delta) => {
    const next = cart
      .map((entry, position) =>
        position === index ? { ...entry, quantity: entry.quantity + delta } : entry
      )
      .filter((entry) => entry.quantity > 0);
    setCart(next);
    refreshTotals(next);
  };

  const removeItem = (index) => {
    const next = cart.filter((_, position) => position !== index);
    setCart(next);
    refreshTotals(next);
  };

  /* ---------------------------------------------------------------------- */
  /* The order                                                                */
  /* ---------------------------------------------------------------------- */

  const pay = async () => {
    if (!cart.length) return;

    const amountMinor = Number(totals?.payable_total_minor || 0);
    const payments = paymentType
      ? [{ payment_method_id: Number(paymentType.id), amount_minor: amountMinor }]
      : [];

    try {
      const order = await placeKioskOrder(session.kiosk_token, kioskCode, {
        items: cart.map((entry) => ({
          item_id: entry.item_id,
          variant_id: entry.variant_id,
          addon_ids: entry.addon_ids,
          quantity: entry.quantity,
          notes: entry.notes,
        })),
        notes: tableRef ? `Table ${tableRef}` : null,
        payments,
      });
      setStatus("done");
      setCart([]);
      setTotals(null);
      toast.success(`Order #${order?.orderId ?? ""}`);
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("channels.kiosk.order_failed"));
    }
  };

  /* ---------------------------------------------------------------------- */
  /* The view                                                                 */
  /* ---------------------------------------------------------------------- */

  const categories = useMemo(() => {
    const ids = new Set();
    const list = [];
    items.forEach((item) => {
      if (item.category_id === null || item.category_id === undefined) return;
      if (ids.has(item.category_id)) return;
      ids.add(item.category_id);
      list.push({ id: item.category_id, title: item.category_title || "" });
    });
    return list;
  }, [items]);

  const visibleItems = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return items.filter((item) => {
      if (category !== "all" && Number(item.category_id) !== Number(category)) return false;
      if (!needle) return true;
      return String(item.title || "").toLowerCase().includes(needle);
    });
  }, [category, items, search]);

  if (status === "loading") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50 dark:bg-black">
        <span role="status" aria-live="polite" className="text-sm text-gray-500">
          {t("channels.kiosk.loading")}
        </span>
      </div>
    );
  }

  if (status === "error") {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-gray-50 dark:bg-black">
        <p className="text-lg font-bold text-gray-700 dark:text-gray-200">
          {t("channels.kiosk.unavailable")}
        </p>
        <p className="max-w-md text-center text-sm text-gray-500">
          {error?.response?.data?.message || t("channels.kiosk.ask_staff")}
        </p>
      </div>
    );
  }

  if (status === "done") {
    return (
      <div
        className="flex min-h-screen flex-col items-center justify-center gap-4 p-8 text-center"
        style={branding ? { backgroundColor: branding.surface, color: branding.text } : undefined}
      >
        <h1 className="text-3xl font-extrabold">{t("channels.kiosk.thank_you")}</h1>
        <p className="max-w-md text-lg">{t("channels.kiosk.order_sent")}</p>
        <button
          type="button"
          onClick={() => {
            setStatus("ready");
            setCart([]);
            setTotals(null);
            setTableRef("");
          }}
          className="rounded-xl px-6 py-3 text-lg font-bold text-white"
          style={branding ? { backgroundColor: branding.primary_action } : undefined}
        >
          {t("channels.kiosk.new_order")}
        </button>
      </div>
    );
  }

  const surfaceStyle = branding
    ? { backgroundColor: branding.surface, color: branding.text }
    : undefined;

  const body = (
    <div
      className="flex min-h-screen flex-col"
      style={surfaceStyle}
      onKeyDown={(event) => {
        if (event.key === "Escape") setKeypad(null);
      }}
    >
      {/* --- the header --- */}
      <header className="flex flex-wrap items-center gap-3 p-4">
        <h1 className="text-2xl font-extrabold">{t("channels.kiosk.menu_title")}</h1>

        {menus.length > 1 ? (
          <div className="flex gap-2">
            {menus.map((menu) => (
              <span
                key={menu.id}
                className="rounded-xl px-3 py-1.5 text-sm font-semibold"
                style={branding ? { backgroundColor: branding.primary_action, color: branding.on_primary } : undefined}
              >
                {menu.name}
              </span>
            ))}
          </div>
        ) : null}

        <label className="ml-auto flex items-center gap-2 rounded-xl border border-gray-300 bg-white px-3 py-2">
          <span className="sr-only">{t("channels.kiosk.search")}</span>
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("channels.kiosk.search")}
            className="w-40 bg-transparent text-sm outline-none"
          />
        </label>
      </header>

      {/* --- the categories --- */}
      <div className="flex gap-2 overflow-x-auto px-4 pb-2">
        <button
          type="button"
          onClick={() => setCategory("all")}
          aria-pressed={category === "all"}
          className="shrink-0 rounded-xl px-4 py-2 text-sm font-semibold"
          style={
            category === "all" && branding
              ? { backgroundColor: branding.primary_action, color: branding.on_primary }
              : undefined
          }
        >
          {t("channels.kiosk.all")}
        </button>
        {categories.map((entry) => (
          <button
            key={entry.id}
            type="button"
            onClick={() => setCategory(entry.id)}
            aria-pressed={Number(category) === Number(entry.id)}
            className="shrink-0 rounded-xl px-4 py-2 text-sm font-semibold"
            style={
              Number(category) === Number(entry.id) && branding
                ? { backgroundColor: branding.primary_action, color: branding.on_primary }
                : undefined
            }
          >
            {entry.title}
          </button>
        ))}
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 p-4 lg:grid-cols-[1fr_24rem]">
        {/* --- the dishes --- */}
        <div className="grid content-start grid-cols-2 gap-3 overflow-y-auto sm:grid-cols-3 xl:grid-cols-4">
          {visibleItems.map((item) => (
            <button
              key={`${item.menu_id}-${item.menu_item_id}`}
              type="button"
              onClick={() => addItem(item)}
              className="flex min-h-[7rem] flex-col items-start gap-1 rounded-2xl border border-gray-200 bg-white p-4 text-left shadow-sm transition hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 active:scale-95 motion-reduce:transition-none"
              style={branding ? { outlineColor: branding.primary } : undefined}
            >
              <span className="text-base font-bold">{item.title}</span>
              <span className="text-sm tabular-nums text-gray-500">
                {Number(item.price || 0).toFixed(2)}
              </span>
            </button>
          ))}
        </div>

        {/* --- the cart --- */}
        <aside
          aria-label="Your order"
          className="flex min-h-0 flex-col rounded-2xl border border-gray-200 bg-white p-4"
        >
          <h2 className="flex items-center gap-2 text-lg font-bold">
            <IconShoppingBag size={20} stroke={iconStroke} aria-hidden="true" />
            {t("channels.kiosk.your_order")}
          </h2>

          <div className="mt-3 flex-1 overflow-y-auto">
            {cart.length === 0 ? (
              <p className="text-sm text-gray-500">{t("channels.kiosk.empty_cart")}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {cart.map((line, index) => (
                  <li
                    key={index}
                    className="flex items-center justify-between gap-2 rounded-xl border border-gray-200 p-2"
                  >
                    <span className="text-sm font-semibold">{line.title}</span>
                    <span className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => changeQuantity(index, -1)}
                        aria-label={`Remove one ${line.title}`}
                        className="flex h-11 w-11 items-center justify-center rounded-lg border border-gray-200"
                      >
                        <IconMinus size={18} stroke={iconStroke} aria-hidden="true" />
                      </button>
                      <span className="w-8 text-center tabular-nums">{line.quantity}</span>
                      <button
                        type="button"
                        onClick={() => changeQuantity(index, 1)}
                        aria-label={`Add one ${line.title}`}
                        className="flex h-11 w-11 items-center justify-center rounded-lg border border-gray-200"
                      >
                        <IconPlus size={18} stroke={iconStroke} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeItem(index)}
                        aria-label={`Remove ${line.title}`}
                        className="flex h-11 w-11 items-center justify-center rounded-lg border border-gray-200 text-red-500"
                      >
                        <IconTrash size={18} stroke={iconStroke} aria-hidden="true" />
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="mt-3 flex flex-col gap-2 border-t border-gray-200 pt-3">
            <label className="flex flex-col gap-1 text-sm font-semibold">
              {t("channels.kiosk.table_ref")}
              <span className="flex items-center gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  value={tableRef}
                  onChange={(event) => setTableRef(event.target.value)}
                  className="w-full rounded-xl border border-gray-300 px-3 py-3 text-base outline-none focus-visible:ring-2"
                />
                <button
                  type="button"
                  onClick={() => setKeypad({ value: tableRef })}
                  aria-label={t("channels.kiosk.keypad")}
                  className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-gray-300 text-xl font-bold"
                >
                  0–9
                </button>
              </span>
            </label>

            {paymentTypes.length ? (
              <label className="flex flex-col gap-1 text-sm font-semibold">
                {t("channels.kiosk.pay_with")}
                <select
                  value={paymentType ? paymentType.id : ""}
                  onChange={(event) =>
                    setPaymentType(
                      paymentTypes.find((entry) => String(entry.id) === event.target.value) || null
                    )
                  }
                  className="rounded-xl border border-gray-300 px-3 py-3 text-base outline-none focus-visible:ring-2"
                >
                  <option value="">{t("channels.kiosk.pay_at_counter")}</option>
                  {paymentTypes
                    .filter((entry) => /cash/i.test(String(entry.title || "")))
                    .map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.title}
                      </option>
                    ))}
                </select>
              </label>
            ) : null}

            <div className="flex items-center justify-between text-lg font-bold">
              <span>{t("channels.kiosk.total")}</span>
              <span className="tabular-nums">
                {Number(totals?.payable_total_minor || 0) / 100 >= 0
                  ? ((Number(totals?.payable_total_minor || 0) / 100).toFixed(2))
                  : "0.00"}
              </span>
            </div>

            <button
              type="button"
              onClick={pay}
              disabled={!cart.length}
              className="rounded-xl px-4 py-4 text-lg font-bold text-white disabled:opacity-50"
              style={branding ? { backgroundColor: branding.primary_action } : undefined}
            >
              {t("channels.kiosk.pay")}
            </button>
          </div>
        </aside>
      </div>

      {/* --- the virtual keypad --- */}
      {keypad ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-4">
            <VirtualKeypad
              value={keypad.value}
              label="Table number"
              onChange={(value) => setKeypad({ ...keypad, value })}
              onSubmit={() => {
                setTableRef(keypad.value);
                setKeypad(null);
              }}
            />
          </div>
        </div>
      ) : null}
    </div>
  );

  if (embedded) return body;
  return body;
}
