/**
 * Floors — the rooms of the restaurant.
 */

import SectionTabs from "../../../components/ui/SectionTabs";
import { HUB_TABS } from "../../../config/hubTabs";
import React, { useState } from "react";
import Page from "../../../components/Page";
import { IconPencil, IconPlus, IconTrash } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import toast from "react-hot-toast";
import { useDiningTranslation } from "../../../i18n/features/dining";
import {
  createFloor,
  deleteFloor,
  reorderFloors,
  updateFloor,
  useFloors,
} from "./api";
import { Modal, StateBlock } from "./ui";

const EMPTY_FORM = { name: "", outlet_id: "", sort_order: 100 };

export default function FloorsPage() {
  const { t } = useDiningTranslation();
  const { data: floors, error, isLoading, mutate } = useFloors();

  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);

  const openCreate = () => {
    setForm(EMPTY_FORM);
    setModal({ mode: "create" });
  };

  const openEdit = (floor) => {
    setForm({
      name: floor.name || "",
      outlet_id: floor.outlet_id ?? "",
      sort_order: floor.sort_order ?? 100,
    });
    setModal({ mode: "edit", floor });
  };

  const save = async () => {
    if (!form.name.trim()) {
      toast.error(t("dining.common.required"));
      return;
    }

    setBusy(true);
    try {
      toast.loading(t("dining.common.loading"));
      const payload = {
        name: form.name.trim(),
        outlet_id: form.outlet_id === "" ? null : Number(form.outlet_id),
        sort_order: Number(form.sort_order || 0),
      };

      if (modal.mode === "create") {
        await createFloor(payload);
        toast.dismiss();
        toast.success(t("dining.floors.created"));
      } else {
        await updateFloor(modal.floor.id, payload);
        toast.dismiss();
        toast.success(t("dining.floors.updated"));
      }
      await mutate();
      setModal(null);
    } catch (err) {
      console.error(err);
      toast.dismiss();
      toast.error(err?.response?.data?.message || t("dining.common.error"));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (floor) => {
    if (!window.confirm(t("dining.floors.delete_confirm"))) return;
    try {
      toast.loading(t("dining.common.loading"));
      await deleteFloor(floor.id);
      toast.dismiss();
      toast.success(t("dining.floors.deleted"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.dismiss();
      toast.error(err?.response?.data?.message || t("dining.common.error"));
    }
  };

  const move = async (floor, direction) => {
    const order = floors.map((entry) => entry.id);
    const index = order.indexOf(floor.id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= order.length) return;

    order.splice(index, 1);
    order.splice(target, 0, floor.id);

    try {
      await reorderFloors(order);
      toast.success(t("dining.floors.reordered"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("dining.common.error"));
    }
  };

  return (
    <Page className="px-8 py-6">
      <SectionTabs tabs={HUB_TABS.tables} />
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-mealy-text">{t("dining.floors.title")}</h3>
          <p className="text-sm text-mealy-gray mt-1">{t("dining.floors.subtitle")}</p>
        </div>
        <button
          onClick={openCreate}
          className="text-sm rounded-lg border transition active:scale-95 hover:shadow-lg px-3 py-2 flex items-center gap-1 text-mealy-text bg-mealy-gray border-mealy-border-green hover:bg-mealy-button-hover"
        >
          <IconPlus size={22} stroke={iconStroke} /> {t("dining.common.add")}
        </button>
      </div>

      <StateBlock
        isLoading={isLoading}
        error={error}
        isEmpty={!isLoading && !error && floors.length === 0}
        onRetry={mutate}
        loadingText={t("dining.common.loading")}
        errorText={t("dining.floors.load_error")}
        emptyText={t("dining.floors.empty")}
      >
        <div className="mt-8 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {floors.map((floor, index) => (
            <div
              key={floor.id}
              className="flex flex-col justify-between gap-4 px-4 py-4 border rounded-2xl text-mealy-text border-mealy-border-green bg-mealy-card-bg"
            >
              <div>
                <p className="text-lg font-medium">{floor.name}</p>
                <p className="text-xs text-mealy-gray mt-1">
                  {t("dining.floors.table_count")}: {floor.table_count ?? 0} ·{" "}
                  {t("dining.floors.seats")}: {floor.seats ?? 0}
                </p>
              </div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1">
                  <button
                    title={t("dining.common.back")}
                    onClick={() => move(floor, -1)}
                    disabled={index === 0}
                    className="w-8 h-8 rounded-full text-mealy-text disabled:opacity-30 hover:bg-mealy-button-hover"
                  >
                    ↑
                  </button>
                  <button
                    title={t("dining.common.all")}
                    onClick={() => move(floor, 1)}
                    disabled={index === floors.length - 1}
                    className="w-8 h-8 rounded-full text-mealy-text disabled:opacity-30 hover:bg-mealy-button-hover"
                  >
                    ↓
                  </button>
                  <button
                    title={t("dining.common.edit")}
                    onClick={() => openEdit(floor)}
                    className="w-8 h-8 rounded-full flex items-center justify-center text-mealy-text hover:bg-mealy-button-hover"
                  >
                    <IconPencil stroke={iconStroke} />
                  </button>
                  <button
                    title={t("dining.common.delete")}
                    onClick={() => remove(floor)}
                    className="w-8 h-8 rounded-full flex items-center justify-center text-mealy-red hover:bg-mealy-button-hover"
                  >
                    <IconTrash stroke={iconStroke} />
                  </button>
                </div>
                <span className="text-xs text-mealy-gray">#{floor.sort_order}</span>
              </div>
            </div>
          ))}
        </div>
      </StateBlock>

      <Modal
        open={Boolean(modal)}
        title={
          modal?.mode === "create" ? t("dining.common.create") : t("dining.common.edit")
        }
        onClose={() => setModal(null)}
        footer={
          <>
            <button
              type="button"
              onClick={() => setModal(null)}
              className="rounded-xl transition active:scale-95 border px-4 py-3 text-mealy-text border-mealy-border-green bg-mealy-card-bg hover:bg-mealy-button-hover"
            >
              {t("dining.common.cancel")}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={save}
              className="rounded-xl transition active:scale-95 hover:shadow-lg px-4 py-3 text-white ml-3 border border-mealy-border-green bg-mealy-green hover:bg-mealy-green-button-hover"
            >
              {t("dining.common.save")}
            </button>
          </>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-gray-500 text-sm" htmlFor="floor-name">
              {t("dining.common.name")}
            </label>
            <input
              id="floor-name"
              type="text"
              className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder={t("dining.floors.name_placeholder")}
            />
          </div>
          <div>
            <label className="mb-1 block text-gray-500 text-sm" htmlFor="floor-order">
              {t("dining.loyalty.sort_order")}
            </label>
            <input
              id="floor-order"
              type="number"
              className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
              value={form.sort_order}
              onChange={(e) => setForm({ ...form, sort_order: e.target.value })}
            />
          </div>
          <div>
            <label className="mb-1 block text-gray-500 text-sm" htmlFor="floor-outlet">
              Outlet id
            </label>
            <input
              id="floor-outlet"
              type="number"
              className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
              value={form.outlet_id}
              onChange={(e) => setForm({ ...form, outlet_id: e.target.value })}
            />
          </div>
        </div>
      </Modal>
    </Page>
  );
}
