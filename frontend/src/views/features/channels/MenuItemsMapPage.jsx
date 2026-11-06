/**
 * The dishes of a menu.
 *
 * A menu references the dishes of the catalogue and may override the price of
 * a dish for that menu only (a breakfast coffee at a different price, a
 * takeaway surcharge, …).
 */

import React, { useEffect, useMemo, useState } from "react";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import Page from "../../../components/Page";
import { DataTable, EmptyState, ErrorState, LoadingState, Modal } from "../../../components/ui";
import { iconStroke } from "../../../config/config";
import toast from "react-hot-toast";
import { useChannelsTranslation } from "../../../i18n/features/channels";
import { useMenuItems } from "../../../controllers/menu_item.controller";
import {
  addMenuItem,
  removeMenuItem,
  updateMenuItem,
  useMenuItems as useMenuDishes,
  useMenus,
} from "./api";

export default function MenuItemsMapPage({
  menuId = null,
  onNavigate = null,
  embedded = false,
}) {
  const { t } = useChannelsTranslation();
  const { data: menus } = useMenus();
  const { data: dishes, isLoading: loadingDishes } = useMenuItems();
  const { data: mapped, error, isLoading, mutate } = useMenuDishes(menuId);

  const [selectedMenu, setSelectedMenu] = useState(menuId);
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState({ menu_item_id: "", price_override: "", sort_order: 100 });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (menuId) setSelectedMenu(menuId);
  }, [menuId]);

  useEffect(() => {
    if (!selectedMenu && menus.length) setSelectedMenu(menus[0].id);
  }, [menus, selectedMenu]);

  const catalogue = useMemo(() => {
    const list = Array.isArray(dishes) ? dishes : dishes?.data || dishes?.menuItems || [];
    return Array.isArray(list) ? list : [];
  }, [dishes]);

  const openAdd = () => {
    setForm({ menu_item_id: "", price_override: "", sort_order: 100 });
    setModal({ mode: "add" });
  };

  const openEdit = (row) => {
    setForm({
      menu_item_id: String(row.menu_item_id),
      price_override: row.price_override === null ? "" : String(row.price_override),
      sort_order: row.sort_order ?? 100,
    });
    setModal({ mode: "edit", row });
  };

  const save = async () => {
    if (!form.menu_item_id) {
      toast.error(t("channels.common.required"));
      return;
    }

    setBusy(true);
    try {
      if (modal?.mode === "edit") {
        await updateMenuItem(selectedMenu, modal.row.id, {
          price_override: form.price_override === "" ? null : Number(form.price_override),
          sort_order: Number(form.sort_order) || 100,
        });
      } else {
        await addMenuItem(selectedMenu, {
          menu_item_id: Number(form.menu_item_id),
          price_override: form.price_override === "" ? null : Number(form.price_override),
          sort_order: Number(form.sort_order) || 100,
        });
      }
      toast.success(t("channels.menus.saved"));
      setModal(null);
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("channels.common.error"));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (row) => {
    try {
      await removeMenuItem(selectedMenu, row.menu_item_id);
      toast.success(t("channels.common.saved"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("channels.common.error"));
    }
  };

  const columns = [
    {
      key: "title",
      header: t("channels.menus.dish"),
      sortable: true,
      render: (row) => <span className="font-semibold text-foreground">{row.title}</span>,
    },
    {
      key: "base_price",
      header: t("channels.menus.base_price"),
      align: "right",
      render: (row) => <span className="tabular-nums">{Number(row.base_price || 0).toFixed(2)}</span>,
    },
    {
      key: "price",
      header: t("channels.menus.price_override"),
      align: "right",
      render: (row) => (
        <span className="tabular-nums">
          {Number(row.price || 0).toFixed(2)}
          {row.has_override ? (
            <span className="ml-1 rounded bg-restro-green-10 px-1 text-[10px] font-bold text-restro-green">
              {t('channels.menus.override')}
            </span>
          ) : null}
        </span>
      ),
    },
    {
      key: "actions",
      header: t("channels.common.actions"),
      render: (row) => (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => openEdit(row)}
            className="rounded-lg border border-restro-border-green px-2 py-1 text-xs font-semibold text-restro-text transition hover:bg-restro-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
          >
            {t("channels.common.edit")}
          </button>
          <button
            type="button"
            onClick={() => remove(row)}
            aria-label={`${t("channels.menus.remove_dish")} ${row.title}`}
            className="rounded-lg p-1.5 text-restro-red transition hover:bg-restro-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
          >
            <IconTrash size={16} stroke={iconStroke} aria-hidden="true" />
          </button>
        </div>
      ),
    },
  ];

  const body = (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground">
            {t("channels.menus.items")}
          </h1>
          <p className="mt-1 text-sm text-restro-text">{t("channels.menus.subtitle")}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="menu-items-menu">
            {t("channels.menus.title")}
          </label>
          <select
            id="menu-items-menu"
            value={selectedMenu || ""}
            onChange={(event) => {
              const value = event.target.value;
              setSelectedMenu(value ? Number(value) : null);
              if (onNavigate) onNavigate("menu-items", { menuId: value ? Number(value) : null });
            }}
            className="rounded-xl border border-restro-border-green bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
          >
            <option value="">—</option>
            {menus.map((menu) => (
              <option key={menu.id} value={menu.id}>
                {menu.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={openAdd}
            disabled={!selectedMenu}
            className="inline-flex items-center gap-2 rounded-xl bg-restro-green px-4 py-2 text-sm font-bold text-white transition hover:bg-restro-green-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green disabled:opacity-50"
          >
            <IconPlus size={18} stroke={iconStroke} aria-hidden="true" />
            {t("channels.menus.add_dish")}
          </button>
        </div>
      </div>

      {!selectedMenu ? (
        <EmptyState title={t("channels.menus.empty")} />
      ) : isLoading ? (
        <LoadingState label={t("channels.common.loading")} />
      ) : error ? (
        <ErrorState
          title={t("channels.common.load_error")}
          description={error?.response?.data?.message || null}
          onRetry={mutate}
        />
      ) : mapped.length === 0 ? (
        <EmptyState title={t("channels.menus.empty_items")} />
      ) : (
        <DataTable
          columns={columns}
          rows={mapped}
          rowKey="id"
          searchable={false}
          pageSize={25}
          caption={t("channels.menus.items")}
        />
      )}

      <Modal
        open={Boolean(modal)}
        onClose={() => setModal(null)}
        title={modal?.mode === "edit" ? t("channels.common.edit") : t("channels.menus.add_dish")}
      >
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm font-semibold text-foreground">
            {t("channels.menus.dish")}
            <select
              value={form.menu_item_id}
              disabled={modal?.mode === "edit"}
              onChange={(event) => setForm({ ...form, menu_item_id: event.target.value })}
              className="rounded-xl border border-restro-border-green bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
            >
              <option value="">—</option>
              {catalogue.map((dish) => (
                <option key={dish.id} value={dish.id}>
                  {dish.title}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-sm font-semibold text-foreground">
            {t("channels.menus.price_override")}
            <input
              type="number"
              step="0.01"
              min="0"
              inputMode="decimal"
              value={form.price_override}
              placeholder={t("channels.menus.no_override")}
              onChange={(event) => setForm({ ...form, price_override: event.target.value })}
              className="rounded-xl border border-restro-border-green bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
            />
          </label>
        </div>

        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setModal(null)}
            className="rounded-xl border border-restro-border-green px-4 py-2 text-sm font-semibold text-restro-text transition hover:bg-restro-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
          >
            {t("channels.common.cancel")}
          </button>
          <button
            type="button"
            onClick={save}
            disabled={busy || loadingDishes}
            className="rounded-xl bg-restro-green px-4 py-2 text-sm font-bold text-white transition hover:bg-restro-green-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green disabled:opacity-50"
          >
            {t("channels.common.save")}
          </button>
        </div>
      </Modal>
    </>
  );

  if (embedded) return body;
  return <Page className="px-4 py-3">{body}</Page>;
}
