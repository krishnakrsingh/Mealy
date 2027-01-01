/**
import SectionTabs from "../../../components/ui/SectionTabs";
import { HUB_TABS } from "../../../config/hubTabs";
 * Delivery zones — where the restaurant delivers and what it costs.
 */

import React, { useState } from "react";
import Page from "../../../components/Page";
import { IconPencil, IconPlus, IconTrash } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import toast from "react-hot-toast";
import { useDiningTranslation } from "../../../i18n/features/dining";
import {
  createDeliveryZone,
  deleteDeliveryZone,
  updateDeliveryZone,
  useDeliveryZones,
} from "./api";
import { Modal, StateBlock, StatusBadge } from "./ui";

const EMPTY_FORM = {
  name: "",
  zone_type: "circle",
  center_lat: "",
  center_lng: "",
  radius_meters: 3000,
  shape_data: "",
  delivery_fee: 0,
  min_order_amount: 0,
  estimated_minutes: 45,
  is_active: true,
};

export default function DeliveryZonesPage() {
  const { t } = useDiningTranslation();
  const { data: zones, error, isLoading, mutate } = useDeliveryZones();

  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);

  const openCreate = () => {
    setForm(EMPTY_FORM);
    setModal({ mode: "create" });
  };

  const openEdit = (zone) => {
    setForm({
      ...EMPTY_FORM,
      ...zone,
      center_lat: zone.center_lat ?? "",
      center_lng: zone.center_lng ?? "",
      radius_meters: zone.radius_meters ?? "",
      shape_data: zone.shape_data ? JSON.stringify(zone.shape_data) : "",
    });
    setModal({ mode: "edit", zone });
  };

  const save = async () => {
    if (!form.name.trim()) {
      toast.error(t("dining.common.required"));
      return;
    }

    setBusy(true);
    try {
      toast.loading(t("dining.common.loading"));

      let shapeData = null;
      if (form.shape_data) {
        try {
          shapeData = JSON.parse(form.shape_data);
        } catch (err) {
          throw new Error(t("dining.zones.polygon_points"));
        }
      }

      const payload = {
        name: form.name.trim(),
        zone_type: form.zone_type,
        center_lat: form.center_lat === "" ? null : Number(form.center_lat),
        center_lng: form.center_lng === "" ? null : Number(form.center_lng),
        radius_meters:
          form.radius_meters === "" ? null : Number(form.radius_meters),
        shape_data: shapeData,
        delivery_fee: Number(form.delivery_fee || 0),
        min_order_amount: Number(form.min_order_amount || 0),
        estimated_minutes:
          form.estimated_minutes === "" ? null : Number(form.estimated_minutes),
        is_active: form.is_active !== false,
      };

      if (modal.mode === "create") {
        await createDeliveryZone(payload);
        toast.dismiss();
        toast.success(t("dining.zones.created"));
      } else {
        await updateDeliveryZone(modal.zone.id, payload);
        toast.dismiss();
        toast.success(t("dining.zones.updated"));
      }
      await mutate();
      setModal(null);
    } catch (err) {
      console.error(err);
      toast.dismiss();
      toast.error(err?.response?.data?.message || err.message || t("dining.common.error"));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (zone) => {
    if (!window.confirm(t("dining.common.confirm"))) return;
    try {
      await deleteDeliveryZone(zone.id);
      toast.success(t("dining.zones.deleted"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("dining.common.error"));
    }
  };

  return (
    <Page className="px-8 py-6">
      <SectionTabs tabs={HUB_TABS.delivery} />
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-mealy-text">{t("dining.zones.title")}</h3>
          <p className="text-sm text-mealy-gray mt-1">{t("dining.zones.subtitle")}</p>
        </div>
        <button
          onClick={openCreate}
          className="text-sm rounded-lg border transition active:scale-95 hover:shadow-lg px-3 py-2 flex items-center gap-1 text-mealy-text bg-mealy-gray border-mealy-border-green hover:bg-mealy-button-hover"
        >
          <IconPlus size={22} stroke={iconStroke} /> {t("dining.zones.add")}
        </button>
      </div>

      <StateBlock
        isLoading={isLoading}
        error={error}
        isEmpty={!isLoading && !error && zones.length === 0}
        onRetry={mutate}
        loadingText={t("dining.common.loading")}
        errorText={t("dining.zones.load_error")}
        emptyText={t("dining.zones.empty")}
      >
        <div className="mt-8 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {zones.map((zone) => (
            <div
              key={zone.id}
              className="px-4 py-4 border rounded-2xl text-mealy-text border-mealy-border-green bg-mealy-card-bg"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-lg font-medium">{zone.name}</p>
                  <p className="text-xs text-mealy-gray">
                    {t(`dining.zones.type_${zone.zone_type}`)}
                  </p>
                </div>
                <StatusBadge
                  status={zone.is_active ? "active" : "inactive"}
                  label={zone.is_active ? t("dining.common.active") : t("dining.common.inactive")}
                />
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-mealy-gray">
                <p>
                  {t("dining.zones.fee")}: <span className="text-mealy-text">{zone.delivery_fee}</span>
                </p>
                <p>
                  {t("dining.zones.min_order")}:{" "}
                  <span className="text-mealy-text">{zone.min_order_amount}</span>
                </p>
                <p>
                  {t("dining.zones.eta_minutes")}:{" "}
                  <span className="text-mealy-text">{zone.estimated_minutes ?? "—"}</span>
                </p>
                <p>
                  {t("dining.zones.radius")}:{" "}
                  <span className="text-mealy-text">{zone.radius_meters ?? "—"}</span>
                </p>
              </div>

              <div className="mt-3 flex gap-1">
                <button
                  title={t("dining.common.edit")}
                  onClick={() => openEdit(zone)}
                  className="w-8 h-8 rounded-full flex items-center justify-center text-mealy-text hover:bg-mealy-button-hover"
                >
                  <IconPencil stroke={iconStroke} />
                </button>
                <button
                  title={t("dining.common.delete")}
                  onClick={() => remove(zone)}
                  className="w-8 h-8 rounded-full flex items-center justify-center text-mealy-red hover:bg-mealy-button-hover"
                >
                  <IconTrash stroke={iconStroke} />
                </button>
              </div>
            </div>
          ))}
        </div>
      </StateBlock>

      <Modal
        open={Boolean(modal)}
        title={modal?.mode === "create" ? t("dining.zones.add") : t("dining.common.edit")}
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
            <label className="mb-1 block text-gray-500 text-sm" htmlFor="zone-name">
              {t("dining.common.name")}
            </label>
            <input
              id="zone-name"
              type="text"
              className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder={t("dining.zones.name_placeholder")}
            />
          </div>

          <div>
            <label className="mb-1 block text-gray-500 text-sm" htmlFor="zone-type">
              {t("dining.zones.zone_type")}
            </label>
            <select
              id="zone-type"
              className="select select-bordered w-full bg-transparent"
              value={form.zone_type}
              onChange={(e) => setForm({ ...form, zone_type: e.target.value })}
            >
              <option value="circle">{t("dining.zones.type_circle")}</option>
              <option value="rectangle">{t("dining.zones.type_rectangle")}</option>
              <option value="polygon">{t("dining.zones.type_polygon")}</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-gray-500 text-sm" htmlFor="zone-radius">
              {t("dining.zones.radius")}
            </label>
            <input
              id="zone-radius"
              type="number"
              className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
              value={form.radius_meters}
              onChange={(e) => setForm({ ...form, radius_meters: e.target.value })}
            />
          </div>

          <div>
            <label className="mb-1 block text-gray-500 text-sm" htmlFor="zone-lat">
              {t("dining.zones.center_lat")}
            </label>
            <input
              id="zone-lat"
              type="number"
              step="0.0000001"
              className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
              value={form.center_lat}
              onChange={(e) => setForm({ ...form, center_lat: e.target.value })}
            />
          </div>

          <div>
            <label className="mb-1 block text-gray-500 text-sm" htmlFor="zone-lng">
              {t("dining.zones.center_lng")}
            </label>
            <input
              id="zone-lng"
              type="number"
              step="0.0000001"
              className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
              value={form.center_lng}
              onChange={(e) => setForm({ ...form, center_lng: e.target.value })}
            />
          </div>

          <div className="sm:col-span-2">
            <label className="mb-1 block text-gray-500 text-sm" htmlFor="zone-shape">
              {form.zone_type === "polygon"
                ? t("dining.zones.polygon_points")
                : t("dining.zones.rectangle_points")}
            </label>
            <textarea
              id="zone-shape"
              className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
              value={form.shape_data}
              onChange={(e) => setForm({ ...form, shape_data: e.target.value })}
              placeholder='[[12.97,77.59],[12.98,77.59],[12.98,77.60],[12.97,77.60]]'
            />
          </div>

          <div>
            <label className="mb-1 block text-gray-500 text-sm" htmlFor="zone-fee">
              {t("dining.zones.fee")}
            </label>
            <input
              id="zone-fee"
              type="number"
              step="0.01"
              className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
              value={form.delivery_fee}
              onChange={(e) => setForm({ ...form, delivery_fee: e.target.value })}
            />
          </div>

          <div>
            <label className="mb-1 block text-gray-500 text-sm" htmlFor="zone-min">
              {t("dining.zones.min_order")}
            </label>
            <input
              id="zone-min"
              type="number"
              step="0.01"
              className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
              value={form.min_order_amount}
              onChange={(e) => setForm({ ...form, min_order_amount: e.target.value })}
            />
          </div>

          <div>
            <label className="mb-1 block text-gray-500 text-sm" htmlFor="zone-eta">
              {t("dining.zones.eta_minutes")}
            </label>
            <input
              id="zone-eta"
              type="number"
              className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
              value={form.estimated_minutes}
              onChange={(e) => setForm({ ...form, estimated_minutes: e.target.value })}
            />
          </div>
        </div>
      </Modal>
    </Page>
  );
}
