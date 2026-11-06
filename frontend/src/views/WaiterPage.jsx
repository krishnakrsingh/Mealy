/**
 * Waiter mode — the tablet workflow of a waiter.
 *
 * A waiter signs in, sees the tables they are responsible for, taps a table,
 * orders against it (with modifiers), sends the order to the kitchen and can
 * add more items to the same check later.
 *
 * THE WAITER NEVER TAKES THE PAYMENT. The check stays open and the money is
 * collected at the counter — a waiter can ask the counter to come over, which
 * pushes a notification to the counter staff.
 */

import React, { useMemo, useState } from "react";
import {
  IconArmchair,
  IconBell,
  IconChefHat,
  IconPlus,
  IconSearch,
} from "@tabler/icons-react";
import Page from "../components/Page";
import { EmptyState, ErrorState, LoadingState, Modal } from "../components/ui";
import { iconStroke } from "../config/config";
import toast from "react-hot-toast";
import { useChannelsTranslation } from "../i18n/features/channels";
import {
  addCheckItems,
  openCheck,
  requestPayment,
  sendCheckToKitchen,
  useCheck,
  useWaiterBootstrap,
} from "./features/channels/api";
import MenuPicker from "../components/pos/MenuPicker";
import TouchCartActions from "../components/pos/TouchCartActions";

/**
 * A line of the order of the waiter.
 *
 * @param {object} item the dish of the menu
 * @param {number} [quantity]
 * @param {number|null} [variantId]
 * @param {number[]} [addonIds]
 * @param {string|null} [notes]
 * @returns {object}
 */
function toLine(item, quantity = 1, variantId = null, addonIds = [], notes = null) {
  return {
    item_id: Number(item.menu_item_id ?? item.id),
    variant_id: variantId,
    addon_ids: addonIds,
    quantity,
    notes,
    title: item.title,
    price: Number(item.price || 0),
  };
}

export default function WaiterPage({ embedded = false, onBack = null }) {
  const { t } = useChannelsTranslation();
  const { data, error, isLoading, mutate } = useWaiterBootstrap();

  const [selectedTable, setSelectedTable] = useState(null);
  const [activeCheck, setActiveCheck] = useState(null);
  const [pending, setPending] = useState([]);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [activeMenu, setActiveMenu] = useState(null);
  const [modifier, setModifier] = useState(null);
  const [busy, setBusy] = useState(false);

  const { data: check, mutate: mutateCheck } = useCheck(activeCheck?.id || null);

  const tables = data?.tables || [];
  const checks = data?.checks || [];
  const menus = data?.menus || [];
  const items = data?.menuItems || [];
  const categories = data?.categories || [];
  const touch = Boolean(data?.modes?.touch);

  const visibleItems = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return items.filter((item) => {
      if (activeMenu && Number(item.menu_id) !== Number(activeMenu)) return false;
      if (category !== "all" && Number(item.category_id) !== Number(category)) return false;
      if (!needle) return true;
      return String(item.title || "").toLowerCase().includes(needle);
    });
  }, [activeMenu, category, items, search]);

  /**
   * Add a line to the order that is being built.
   * @param {object} line
   */
  const pushLine = (line) => {
    if (!activeCheck) {
      toast.error(t("channels.waiter.no_table"));
      return;
    }
    setPending((current) => [...current, line]);
  };

  const addItem = (item) => {
    const hasModifiers = (item.variants?.length || 0) + (item.addons?.length || 0) > 0;
    if (hasModifiers) {
      setModifier({ item, variantId: item.variants?.[0]?.id || null, addonIds: [] });
      return;
    }
    pushLine(toLine(item));
  };

  const selectTable = async (table) => {
    setSelectedTable(table);
    setPending([]);

    if (table.open_order_id) {
      setActiveCheck({ id: table.open_order_id, table_title: table.table_title });
      return;
    }

    setActiveCheck(null);

    setBusy(true);
    try {
      const response = await openCheck({ table_id: table.id });
      toast.success(t("channels.waiter.check_opened"));
      setActiveCheck(
        response.data?.data || { id: table.open_order_id, table_title: table.table_title }
      );
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("channels.common.error"));
    } finally {
      setBusy(false);
    }
  };

  const sendToKitchen = async () => {
    if (!activeCheck) return;
    setBusy(true);
    try {
      // The lines that are not on the check yet are added first.
      if (pending.length) {
        await addCheckItems(
          activeCheck.id,
          pending.map((line) => ({
            item_id: line.item_id,
            variant_id: line.variant_id,
            addon_ids: line.addon_ids,
            quantity: line.quantity,
            notes: line.notes,
          }))
        );
      }
      await sendCheckToKitchen(activeCheck.id);
      toast.success(t("channels.waiter.sent"));
      setPending([]);
      await mutate();
      await mutateCheck();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("channels.common.error"));
    } finally {
      setBusy(false);
    }
  };

  const askForPayment = async () => {
    if (!activeCheck) return;
    setBusy(true);
    try {
      await requestPayment(activeCheck.id, null);
      toast.success(t("channels.waiter.requested"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("channels.common.error"));
    } finally {
      setBusy(false);
    }
  };

  const body = (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground">
            {t("channels.waiter.title")}
          </h1>
          <p className="mt-1 text-sm text-restro-text">{t("channels.waiter.subtitle")}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {menus.length ? (
            <MenuPicker
              menus={menus}
              value={activeMenu}
              onChange={setActiveMenu}
              allLabel={t("channels.common.all")}
              onSelectAll={() => setActiveMenu(null)}
            />
          ) : null}
          {onBack ? (
            <button
              type="button"
              onClick={onBack}
              className="rounded-xl border border-restro-border-green px-3 py-2 text-sm font-semibold text-restro-text transition hover:bg-restro-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
            >
              {t("channels.pos.back_to_register")}
            </button>
          ) : null}
        </div>
      </div>

      {isLoading ? (
        <LoadingState label={t("channels.common.loading")} />
      ) : error ? (
        <ErrorState
          title={t("channels.common.load_error")}
          description={error?.response?.data?.message || null}
          onRetry={mutate}
        />
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-[18rem_1fr_22rem]">
          {/* --- my tables + my checks --- */}
          <div className="flex min-h-0 flex-col gap-4 overflow-y-auto">
            <section
              aria-labelledby="waiter-tables"
              className="rounded-2xl border border-restro-border-green p-3"
            >
              <h2
                id="waiter-tables"
                className="mb-2 text-sm font-bold uppercase tracking-wider text-restro-text"
              >
                {t("channels.waiter.tables")}
              </h2>

              {tables.length === 0 ? (
                <EmptyState title={t("channels.waiter.empty_tables")} />
              ) : (
                <ul className="flex flex-col gap-2">
                  {tables.map((table) => {
                    const isSelected = selectedTable?.id === table.id;
                    return (
                      <li key={table.id}>
                        <button
                          type="button"
                          onClick={() => selectTable(table)}
                          aria-pressed={isSelected}
                          className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-3 text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green motion-reduce:transition-none ${
                            isSelected
                              ? "border-restro-green bg-restro-green-10"
                              : "border-restro-border-green bg-background hover:bg-restro-button-hover"
                          } ${touch ? "py-4" : ""}`}
                        >
                          <span className="flex items-center gap-2">
                            <IconArmchair size={18} stroke={iconStroke} aria-hidden="true" />
                            <span className="font-semibold text-foreground">{table.table_title}</span>
                          </span>
                          <span className="text-xs text-restro-text">
                            {table.floor || "—"}
                            {table.open_order_id ? ` · #${table.open_token_no}` : ""}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section
              aria-labelledby="waiter-checks"
              className="rounded-2xl border border-restro-border-green p-3"
            >
              <h2
                id="waiter-checks"
                className="mb-2 text-sm font-bold uppercase tracking-wider text-restro-text"
              >
                {t("channels.waiter.checks")}
              </h2>

              {checks.length === 0 ? (
                <EmptyState title={t("channels.waiter.empty_checks")} />
              ) : (
                <ul className="flex flex-col gap-2">
                  {checks.map((entry) => (
                    <li key={entry.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveCheck(entry);
                          setSelectedTable(
                            tables.find((table) => table.id === entry.table_id) || null
                          );
                          setPending([]);
                        }}
                        aria-pressed={activeCheck?.id === entry.id}
                        className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green ${
                          activeCheck?.id === entry.id
                            ? "border-restro-green bg-restro-green-10"
                            : "border-restro-border-green bg-background hover:bg-restro-button-hover"
                        }`}
                      >
                        <span className="font-semibold text-foreground">
                          {entry.table_title || `#${entry.token_no}`}
                        </span>
                        <span className="text-xs text-restro-text">
                          {entry.item_count} {t("channels.waiter.items")}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          {/* --- the menu --- */}
          <section
            aria-labelledby="waiter-menu"
            className="flex min-h-0 flex-col rounded-2xl border border-restro-border-green"
          >
            <div className="flex flex-wrap items-center gap-2 border-b border-restro-border-green p-3">
              <h2
                id="waiter-menu"
                className="text-sm font-bold uppercase tracking-wider text-restro-text"
              >
                {t("channels.waiter.menu")}
              </h2>

              <label className="ml-auto flex items-center gap-2 rounded-xl border border-restro-border-green bg-background px-3 py-2">
                <IconSearch size={16} stroke={iconStroke} aria-hidden="true" />
                <span className="sr-only">{t("channels.common.search")}</span>
                <input
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder={t("channels.common.search")}
                  className="w-40 bg-transparent text-sm outline-none"
                />
              </label>
            </div>

            <div className="flex gap-2 overflow-x-auto border-b border-restro-border-green p-2">
              <button
                type="button"
                onClick={() => setCategory("all")}
                aria-pressed={category === "all"}
                className={`shrink-0 rounded-xl px-3 py-2 text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green ${
                  category === "all"
                    ? "bg-restro-green text-white"
                    : "bg-restro-gray text-restro-text"
                }`}
              >
                {t("channels.common.all")}
              </button>
              {categories.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => setCategory(entry.id)}
                  aria-pressed={Number(category) === Number(entry.id)}
                  className={`shrink-0 rounded-xl px-3 py-2 text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green ${
                    Number(category) === Number(entry.id)
                      ? "bg-restro-green text-white"
                      : "bg-restro-gray text-restro-text"
                }`}
                >
                  {entry.title}
                </button>
              ))}
            </div>

            <div className="grid flex-1 grid-cols-2 content-start gap-3 overflow-y-auto p-3 sm:grid-cols-3 xl:grid-cols-4">
              {visibleItems.length === 0 ? (
                <div className="col-span-full">
                  <EmptyState title={t("channels.common.empty")} />
                </div>
              ) : (
                visibleItems.map((item) => (
                  <button
                    key={`${item.menu_id}-${item.menu_item_id}`}
                    type="button"
                    onClick={() => addItem(item)}
                    disabled={busy}
                    className={`flex flex-col items-start gap-1 rounded-2xl border border-restro-border-green bg-background p-3 text-left transition hover:bg-restro-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green active:scale-95 disabled:opacity-50 motion-reduce:transition-none ${
                      touch ? "min-h-[8rem] p-4" : ""
                    }`}
                  >
                    <span className="text-sm font-bold text-foreground">{item.title}</span>
                    <span className="text-xs tabular-nums text-restro-text">
                      {Number(item.price || 0).toFixed(2)}
                    </span>
                    {item.variants?.length ? (
                      <span className="text-[10px] uppercase tracking-wide text-restro-text">
                        {item.variants.length} {t("channels.waiter.variants")}
                      </span>
                    ) : null}
                  </button>
                ))
              )}
            </div>
          </section>

          {/* --- the order --- */}
          <aside
            aria-labelledby="waiter-order"
            className="flex min-h-0 flex-col rounded-2xl border border-restro-border-green"
          >
            <h2
              id="waiter-order"
              className="border-b border-restro-border-green p-3 text-sm font-bold uppercase tracking-wider text-restro-text"
            >
              {t("channels.waiter.order")}
              {selectedTable ? ` — ${selectedTable.table_title}` : ""}
            </h2>

            <div className="flex-1 overflow-y-auto p-3">
              {check?.items?.length ? (
                <ul className="mb-3 flex flex-col gap-2">
                  {check.items.map((item) => (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-restro-border-green p-2 text-sm"
                    >
                      <span className="text-foreground">
                        {item.title} × {item.quantity}
                      </span>
                      <span className="tabular-nums text-restro-text">
                        {(Number(item.price || 0) * Number(item.quantity || 0)).toFixed(2)}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}

              {pending.length === 0 ? (
                !check?.items?.length ? (
                  <p className="text-sm text-restro-text">{t("channels.common.empty")}</p>
                ) : null
              ) : (
                <ul className="flex flex-col gap-2">
                  {pending.map((line, index) => (
                    <li
                      key={index}
                      className="flex items-center justify-between gap-2 rounded-xl border border-restro-border-green p-2"
                    >
                      <span className="text-sm text-foreground">
                        {line.title} × {line.quantity}
                      </span>
                      <TouchCartActions
                        quantity={line.quantity}
                        size={touch ? "lg" : "md"}
                        onIncrease={() =>
                          setPending(
                            pending.map((entry, position) =>
                              position === index
                                ? { ...entry, quantity: entry.quantity + 1 }
                                : entry
                            )
                          )
                        }
                        onDecrease={() =>
                          setPending(
                            pending
                              .map((entry, position) =>
                                position === index
                                  ? { ...entry, quantity: entry.quantity - 1 }
                                  : entry
                              )
                              .filter((entry) => entry.quantity > 0)
                          )
                        }
                        onRemove={() =>
                          setPending(pending.filter((_, position) => position !== index))
                        }
                      />
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="flex flex-col gap-2 border-t border-restro-border-green p-3">
              <button
                type="button"
                onClick={sendToKitchen}
                disabled={!activeCheck || busy}
                className={`flex items-center justify-center gap-2 rounded-xl border border-restro-border-green px-4 py-3 text-sm font-bold text-restro-text transition hover:bg-restro-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green disabled:opacity-50 ${
                  touch ? "py-4" : ""
                }`}
              >
                <IconChefHat size={18} stroke={iconStroke} aria-hidden="true" />
                {t("channels.waiter.send_to_kitchen")}
              </button>

              <button
                type="button"
                onClick={askForPayment}
                disabled={!activeCheck || busy}
                className={`flex items-center justify-center gap-2 rounded-xl bg-restro-green px-4 py-3 text-sm font-bold text-white transition hover:bg-restro-green-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green disabled:opacity-50 ${
                  touch ? "py-4" : ""
                }`}
              >
                <IconBell size={18} stroke={iconStroke} aria-hidden="true" />
                {t("channels.waiter.request_payment")}
              </button>

              <p className="text-xs text-restro-text">{t("channels.waiter.payment_at_counter")}</p>
            </div>
          </aside>
        </div>
      )}

      {/* --- the modifiers of a dish --- */}
      <Modal
        open={Boolean(modifier)}
        onClose={() => setModifier(null)}
        title={modifier?.item?.title || ""}
      >
        {modifier ? (
          <div className="flex flex-col gap-4">
            {modifier.item.variants?.length ? (
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-1 text-sm font-semibold text-foreground">
                  {t("channels.waiter.variants")}
                </legend>
                {modifier.item.variants.map((variant) => (
                  <label key={variant.id} className="flex cursor-pointer items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="waiter-variant"
                      className="radio"
                      checked={Number(modifier.variantId) === Number(variant.id)}
                      onChange={() => setModifier({ ...modifier, variantId: variant.id })}
                    />
                    <span className="text-foreground">{variant.title}</span>
                    <span className="tabular-nums text-restro-text">
                      {Number(variant.price || 0).toFixed(2)}
                    </span>
                  </label>
                ))}
              </fieldset>
            ) : null}

            {modifier.item.addons?.length ? (
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-1 text-sm font-semibold text-foreground">
                  {t("channels.waiter.addons")}
                </legend>
                {modifier.item.addons.map((addon) => (
                  <label key={addon.id} className="flex cursor-pointer items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="checkbox checkbox-sm"
                      checked={modifier.addonIds.includes(addon.id)}
                      onChange={(event) =>
                        setModifier({
                          ...modifier,
                          addonIds: event.target.checked
                            ? [...modifier.addonIds, addon.id]
                            : modifier.addonIds.filter((id) => id !== addon.id),
                        })
                      }
                    />
                    <span className="text-foreground">{addon.title}</span>
                    <span className="tabular-nums text-restro-text">
                      {Number(addon.price || 0).toFixed(2)}
                    </span>
                  </label>
                ))}
              </fieldset>
            ) : null}
          </div>
        ) : null}

        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setModifier(null)}
            className="rounded-xl border border-restro-border-green px-4 py-2 text-sm font-semibold text-restro-text transition hover:bg-restro-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
          >
            {t("channels.common.cancel")}
          </button>
          <button
            type="button"
            onClick={() => {
              const line = toLine(modifier.item, 1, modifier.variantId, modifier.addonIds, null);
              setModifier(null);
              pushLine(line);
            }}
            className="inline-flex items-center gap-2 rounded-xl bg-restro-green px-4 py-2 text-sm font-bold text-white transition hover:bg-restro-green-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
          >
            <IconPlus size={16} stroke={iconStroke} aria-hidden="true" />
            {t("channels.common.add")}
          </button>
        </div>
      </Modal>
    </div>
  );

  if (embedded) return body;
  return <Page className="px-4 py-3 flex flex-col min-h-0">{body}</Page>;
}
