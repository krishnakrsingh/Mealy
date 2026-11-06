/**
 * Menus — the menus of the tenant and their availability windows.
 *
 * A tenant can publish a breakfast, a lunch and a dinner menu. Every menu has
 * its own window (`from` → `to`), its own weekdays and the flag that says the
 * window runs over midnight (22:00 → 02:00).
 */

import React, { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { IconPencil, IconPlus, IconTrash, IconToolsKitchen2 } from "@tabler/icons-react";
import Page from "../../../components/Page";
import { DataTable, EmptyState, ErrorState, LoadingState, Modal, StatusBadge } from "../../../components/ui";
import { iconStroke } from "../../../config/config";
import toast from "react-hot-toast";
import { useChannelsTranslation } from "../../../i18n/features/channels";
import {
  createMenu,
  deleteMenu,
  updateMenu,
  useActiveMenus,
  useMenus,
} from "./api";

const WEEKDAYS = [
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
  { value: 6, label: "Sat" },
  { value: 0, label: "Sun" },
];

const EMPTY_FORM = {
  name: "",
  code: "",
  description: "",
  available_from: "",
  available_to: "",
  available_days: "",
  ends_on_next_day: false,
  is_active: true,
  sort_order: 100,
};

/**
 * @param {string} value "HH:MM" or "HH:MM:SS"
 * @returns {string}
 */
function toInputTime(value) {
  return value ? String(value).slice(0, 5) : "";
}

/**
 * @param {string} value "1,2,3" or ""
 * @returns {number[]}
 */
function toDayList(value) {
  if (!value) return [];
  return String(value)
    .split(",")
    .map((entry) => Number(entry.trim()))
    .filter((entry) => Number.isInteger(entry) && entry >= 0 && entry <= 6);
}

export default function MenusPage({ onNavigate = null, embedded = false }) {
  const { t } = useChannelsTranslation();
  const { data: menus, error, isLoading, mutate } = useMenus();
  const { data: active } = useActiveMenus();

  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);

  const activeIds = useMemo(
    () => new Set((active?.menus || []).map((menu) => Number(menu.id))),
    [active]
  );

  const openCreate = () => {
    setForm(EMPTY_FORM);
    setModal({ mode: "create" });
  };

  const openEdit = (menu) => {
    setForm({
      name: menu.name || "",
      code: menu.code || "",
      description: menu.description || "",
      available_from: toInputTime(menu.available_from),
      available_to: toInputTime(menu.available_to),
      available_days: menu.available_days || "",
      ends_on_next_day: Boolean(menu.ends_on_next_day),
      is_active: Boolean(menu.is_active),
      sort_order: menu.sort_order ?? 100,
    });
    setModal({ mode: "edit", menu });
  };

  const save = async () => {
    if (!form.name.trim()) {
      toast.error(t("channels.common.required"));
      return;
    }

    const payload = {
      name: form.name.trim(),
      code: form.code.trim() || null,
      description: form.description.trim() || null,
      available_from: form.available_from || null,
      available_to: form.available_to || null,
      available_days: toDayList(form.available_days),
      ends_on_next_day: form.ends_on_next_day,
      is_active: form.is_active,
      sort_order: Number(form.sort_order) || 100,
    };

    setBusy(true);
    try {
      if (modal?.mode === "edit") {
        await updateMenu(modal.menu.id, payload);
      } else {
        await createMenu(payload);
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

  const remove = async (menu) => {
    if (!window.confirm(t("channels.menus.delete_confirm"))) return;
    try {
      await deleteMenu(menu.id);
      toast.success(t("channels.common.saved"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("channels.common.error"));
    }
  };

  const columns = [
    {
      key: "name",
      header: t("channels.menus.name"),
      sortable: true,
      render: (menu) => (
        <div className="flex items-center gap-2">
          <IconToolsKitchen2 size={16} stroke={iconStroke} aria-hidden="true" />
          <span className="font-semibold text-foreground">{menu.name}</span>
        </div>
      ),
    },
    {
      key: "window",
      header: t("channels.menus.window"),
      sortable: false,
      render: (menu) => {
        if (!menu.available_from && !menu.available_to) {
          return <span className="text-restro-text">{t("channels.menus.always")}</span>;
        }
        return (
          <span className="tabular-nums">
            {toInputTime(menu.available_from) || "00:00"} –{" "}
            {toInputTime(menu.available_to) || "23:59"}
            {menu.ends_on_next_day ? " (+1)" : ""}
          </span>
        );
      },
    },
    {
      key: "days",
      header: t("channels.menus.available_days"),
      sortable: false,
      render: (menu) => {
        const days = toDayList(menu.available_days);
        if (!days.length) return <span className="text-restro-text">—</span>;
        return (
          <span className="flex flex-wrap gap-1">
            {days.map((day) => (
              <span
                key={day}
                className="rounded-md bg-restro-gray px-1.5 py-0.5 text-xs text-restro-text"
              >
                {WEEKDAYS.find((entry) => entry.value === day)?.label || day}
              </span>
            ))}
          </span>
        );
      },
    },
    {
      key: "status",
      header: t("channels.common.actions"),
      sortable: false,
      render: (menu) => {
        const isServed = activeIds.has(Number(menu.id));
        return (
          <div className="flex items-center gap-2">
            <StatusBadge
              domain="order"
              status={isServed ? "completed" : "cancelled"}
              label={isServed ? t("channels.menus.active_now") : t("channels.menus.closed_now")}
            />
            <button
              type="button"
              onClick={() => (onNavigate ? onNavigate("menu-items", { menuId: menu.id }) : null)}
              className="rounded-lg border border-restro-border-green px-2 py-1 text-xs font-semibold text-restro-text transition hover:bg-restro-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
            >
              {t("channels.menus.manage_items")}
            </button>
            <button
              type="button"
              onClick={() => openEdit(menu)}
              aria-label={`${t("channels.common.edit")} ${menu.name}`}
              className="rounded-lg p-1.5 text-restro-text transition hover:bg-restro-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
            >
              <IconPencil size={16} stroke={iconStroke} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => remove(menu)}
              aria-label={`${t("channels.common.delete")} ${menu.name}`}
              className="rounded-lg p-1.5 text-restro-red transition hover:bg-restro-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
            >
              <IconTrash size={16} stroke={iconStroke} aria-hidden="true" />
            </button>
          </div>
        );
      },
    },
  ];

  const body = (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground">
            {t("channels.menus.title")}
          </h1>
          <p className="mt-1 text-sm text-restro-text">{t("channels.menus.subtitle")}</p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 rounded-xl border border-restro-border-green bg-restro-green px-4 py-2 text-sm font-bold text-white transition hover:bg-restro-green-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
        >
          <IconPlus size={18} stroke={iconStroke} aria-hidden="true" />
          {t("channels.menus.create")}
        </button>
      </div>

      {isLoading ? (
        <LoadingState label={t("channels.common.loading")} />
      ) : error ? (
        <ErrorState
          title={t("channels.common.load_error")}
          description={error?.response?.data?.message || null}
          onRetry={mutate}
        />
      ) : menus.length === 0 ? (
        <EmptyState
          title={t("channels.menus.empty")}
          action={
            <button
              type="button"
              onClick={openCreate}
              className="rounded-xl bg-restro-green px-4 py-2 text-sm font-bold text-white"
            >
              {t("channels.menus.create")}
            </button>
          }
        />
      ) : (
        <DataTable
          columns={columns}
          rows={menus}
          rowKey="id"
          searchable={false}
          pageSize={20}
          caption={t("channels.menus.title")}
        />
      )}

      <Modal
        open={Boolean(modal)}
        onClose={() => setModal(null)}
        title={modal?.mode === "edit" ? t("channels.menus.edit") : t("channels.menus.create")}
      >
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm font-semibold text-foreground">
            {t("channels.menus.name")}
            <input
              type="text"
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              className="rounded-xl border border-restro-border-green bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
            />
          </label>

          <label className="flex flex-col gap-1 text-sm font-semibold text-foreground">
            {t("channels.menus.code")}
            <input
              type="text"
              value={form.code}
              onChange={(event) => setForm({ ...form, code: event.target.value })}
              className="rounded-xl border border-restro-border-green bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-sm font-semibold text-foreground">
              {t("channels.menus.available_from")}
              <input
                type="time"
                value={form.available_from}
                onChange={(event) => setForm({ ...form, available_from: event.target.value })}
                className="rounded-xl border border-restro-border-green bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
              />
            </label>

            <label className="flex flex-col gap-1 text-sm font-semibold text-foreground">
              {t("channels.menus.available_to")}
              <input
                type="time"
                value={form.available_to}
                onChange={(event) => setForm({ ...form, available_to: event.target.value })}
                className="rounded-xl border border-restro-border-green bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
              />
            </label>
          </div>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-semibold text-foreground">
              {t("channels.menus.available_days")}
            </legend>
            <div className="flex flex-wrap gap-2">
              {WEEKDAYS.map((day) => {
                const selected = toDayList(form.available_days).includes(day.value);
                return (
                  <button
                    key={day.value}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      const days = toDayList(form.available_days);
                      const next = selected
                        ? days.filter((entry) => entry !== day.value)
                        : [...days, day.value];
                      setForm({ ...form, available_days: next.sort().join(",") });
                    }}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green ${
                      selected
                        ? "border-restro-green bg-restro-green text-white"
                        : "border-restro-border-green bg-background text-restro-text"
                    }`}
                  >
                    {day.label}
                  </button>
                );
              })}
            </div>
          </fieldset>

          <label className="flex items-center gap-2 text-sm text-foreground">
            <input
              type="checkbox"
              checked={form.ends_on_next_day}
              onChange={(event) => setForm({ ...form, ends_on_next_day: event.target.checked })}
              className="checkbox checkbox-sm"
            />
            {t("channels.menus.ends_on_next_day")}
          </label>

          <label className="flex items-center gap-2 text-sm text-foreground">
            <input
              type="checkbox"
              checked={form.is_active}
              onChange={(event) => setForm({ ...form, is_active: event.target.checked })}
              className="checkbox checkbox-sm"
            />
            {t("channels.common.active")}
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
            disabled={busy}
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
