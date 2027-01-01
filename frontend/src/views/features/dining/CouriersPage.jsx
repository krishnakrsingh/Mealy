/**
import SectionTabs from "../../../components/ui/SectionTabs";
import { HUB_TABS } from "../../../config/hubTabs";
 * Couriers — the delivery team and the jobs waiting for them.
 */

import React, { useState } from "react";
import Page from "../../../components/Page";
import { IconPencil, IconPlus, IconTrash } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import toast from "react-hot-toast";
import { useDiningTranslation } from "../../../i18n/features/dining";
import {
  createCourier,
  deleteCourier,
  setCourierAvailability,
  updateCourier,
  useCourierJobs,
  useCouriers,
} from "./api";
import { Modal, StateBlock, StatusBadge } from "./ui";

const EMPTY_FORM = {
  name: "",
  phone: "",
  email: "",
  vehicle_type: "bike",
  vehicle_number: "",
  is_available: true,
};

const VEHICLES = ["bike", "scooter", "car", "bicycle", "foot", "other"];

export default function CouriersPage() {
  const { t } = useDiningTranslation();
  const { data: couriers, error, isLoading, mutate } = useCouriers({
    includeInactive: "true",
  });
  const { data: jobs } = useCourierJobs();

  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);

  const openCreate = () => {
    setForm(EMPTY_FORM);
    setModal({ mode: "create" });
  };

  const openEdit = (courier) => {
    setForm({ ...EMPTY_FORM, ...courier });
    setModal({ mode: "edit", courier });
  };

  const save = async () => {
    if (!form.name.trim()) {
      toast.error(t("dining.common.required"));
      return;
    }

    setBusy(true);
    try {
      toast.loading(t("dining.common.loading"));
      if (modal.mode === "create") {
        await createCourier(form);
        toast.dismiss();
        toast.success(t("dining.couriers.created"));
      } else {
        await updateCourier(modal.courier.id, form);
        toast.dismiss();
        toast.success(t("dining.couriers.updated"));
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

  const remove = async (courier) => {
    if (!window.confirm(t("dining.common.confirm"))) return;
    try {
      await deleteCourier(courier.id);
      toast.success(t("dining.couriers.deleted"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("dining.common.error"));
    }
  };

  const toggle = async (courier) => {
    try {
      await setCourierAvailability(courier.id, !courier.is_available);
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
          <h3 className="text-3xl font-light text-mealy-text">{t("dining.couriers.title")}</h3>
          <p className="text-sm text-mealy-gray mt-1">{t("dining.couriers.subtitle")}</p>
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
        isEmpty={!isLoading && !error && couriers.length === 0}
        onRetry={mutate}
        loadingText={t("dining.common.loading")}
        errorText={t("dining.couriers.load_error")}
        emptyText={t("dining.couriers.empty")}
      >
        <div className="mt-8 grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 grid grid-cols-1 md:grid-cols-2 gap-4">
            {couriers.map((courier) => (
              <div
                key={courier.id}
                className="px-4 py-4 border rounded-2xl text-mealy-text border-mealy-border-green bg-mealy-card-bg"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-lg font-medium">{courier.name}</p>
                    <p className="text-xs text-mealy-gray">
                      {t(`dining.couriers.vehicle_${courier.vehicle_type}`)}
                      {courier.vehicle_number ? ` · ${courier.vehicle_number}` : ""}
                    </p>
                    <p className="text-xs text-mealy-gray">{courier.phone || "—"}</p>
                  </div>
                  <StatusBadge
                    status={courier.is_available ? "active" : "inactive"}
                    label={
                      courier.is_available
                        ? t("dining.couriers.availability")
                        : t("dining.common.inactive")
                    }
                  />
                </div>

                <div className="mt-3 flex items-center gap-2">
                  <label className="relative flex cursor-pointer no-drag items-center">
                    <input
                      type="checkbox"
                      className="sr-only peer"
                      checked={Boolean(courier.is_available)}
                      onChange={() => toggle(courier)}
                    />
                    <div className="w-11 h-6 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border after:rounded-full after:h-5 after:w-5 after:transition-all bg-mealy-checkbox peer-checked:bg-mealy-green" />
                  </label>

                  <button
                    title={t("dining.common.edit")}
                    onClick={() => openEdit(courier)}
                    className="w-8 h-8 rounded-full flex items-center justify-center text-mealy-text hover:bg-mealy-button-hover"
                  >
                    <IconPencil stroke={iconStroke} />
                  </button>
                  <button
                    title={t("dining.common.delete")}
                    onClick={() => remove(courier)}
                    className="w-8 h-8 rounded-full flex items-center justify-center text-mealy-red hover:bg-mealy-button-hover"
                  >
                    <IconTrash stroke={iconStroke} />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="px-4 py-4 border rounded-2xl text-mealy-text border-mealy-border-green bg-mealy-card-bg">
            <h4 className="text-lg">{t("dining.couriers.jobs")}</h4>
            {jobs.length === 0 ? (
              <p className="mt-4 text-sm text-mealy-gray">{t("dining.couriers.jobs_empty")}</p>
            ) : (
              <div className="mt-4 space-y-2">
                {jobs.map((job) => (
                  <div
                    key={job.id}
                    className="px-3 py-2 border rounded-xl border-mealy-border-green"
                  >
                    <p className="text-sm font-medium">{job.customer_name}</p>
                    <p className="text-xs text-mealy-gray">
                      {[job.address_line1, job.city, job.pincode].filter(Boolean).join(", ")}
                    </p>
                    <div className="mt-1">
                      <StatusBadge status={job.status} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </StateBlock>

      <Modal
        open={Boolean(modal)}
        title={modal?.mode === "create" ? t("dining.common.add") : t("dining.common.edit")}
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
            <label className="mb-1 block text-gray-500 text-sm" htmlFor="courier-name">
              {t("dining.common.name")}
            </label>
            <input
              id="courier-name"
              type="text"
              className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder={t("dining.couriers.name_placeholder")}
            />
          </div>
          <div>
            <label className="mb-1 block text-gray-500 text-sm" htmlFor="courier-phone">
              {t("dining.common.phone")}
            </label>
            <input
              id="courier-phone"
              type="text"
              className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
            />
          </div>
          <div>
            <label className="mb-1 block text-gray-500 text-sm" htmlFor="courier-email">
              {t("dining.common.email")}
            </label>
            <input
              id="courier-email"
              type="email"
              className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          </div>
          <div>
            <label className="mb-1 block text-gray-500 text-sm" htmlFor="courier-vehicle">
              {t("dining.couriers.vehicle")}
            </label>
            <select
              id="courier-vehicle"
              className="select select-bordered w-full bg-transparent"
              value={form.vehicle_type}
              onChange={(e) => setForm({ ...form, vehicle_type: e.target.value })}
            >
              {VEHICLES.map((vehicle) => (
                <option key={vehicle} value={vehicle}>
                  {t(`dining.couriers.vehicle_${vehicle}`)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-gray-500 text-sm" htmlFor="courier-plate">
              {t("dining.couriers.vehicle_number")}
            </label>
            <input
              id="courier-plate"
              type="text"
              className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
              value={form.vehicle_number}
              onChange={(e) => setForm({ ...form, vehicle_number: e.target.value })}
            />
          </div>
        </div>
      </Modal>
    </Page>
  );
}
