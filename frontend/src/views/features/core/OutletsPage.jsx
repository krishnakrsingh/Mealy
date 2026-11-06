import React, { useMemo, useState } from "react";
import Page from "../../../components/Page";
import {
  IconBuildingStore,
  IconCheck,
  IconPencil,
  IconPlus,
  IconRefresh,
  IconTrash,
} from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import toast from "react-hot-toast";
import { useCoreTranslation } from "../../../i18n/features/core";
import {
  createOutlet,
  deleteOutlet,
  seedDefaultOutlet,
  setDefaultOutlet,
  setOutletStatus,
  updateOutlet,
  useOutlets,
} from "./api";

const EMPTY_FORM = {
  name: "",
  code: "",
  address: "",
  phone: "",
  email: "",
  city: "",
  state: "",
  country: "",
  pincode: "",
  currency: "INR",
  timezone: "Asia/Kolkata",
  gstin: "",
  fssai_license: "",
  sac_code: "",
  invoice_prefix: "",
  token_prefix: "",
  business_day_start_hour: 0,
};

export default function OutletsPage() {
  const { t } = useCoreTranslation();
  const [includeInactive, setIncludeInactive] = useState(false);
  const { data: outlets, error, isLoading, mutate } = useOutlets(includeInactive);

  const [modal, setModal] = useState(null); // { mode, outlet }
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);

  const hasOutlets = useMemo(() => outlets.length > 0, [outlets]);

  const openCreate = () => {
    setForm(EMPTY_FORM);
    setModal({ mode: "create", outlet: null });
  };

  const openEdit = (outlet) => {
    setForm({
      ...EMPTY_FORM,
      ...Object.keys(EMPTY_FORM).reduce((acc, key) => {
        if (outlet[key] !== undefined && outlet[key] !== null) acc[key] = outlet[key];
        return acc;
      }, {}),
    });
    setModal({ mode: "edit", outlet });
  };

  const setField = (key) => (event) => {
    const { value } = event.target;
    setForm((previous) => ({ ...previous, [key]: value }));
  };

  const handleSave = async () => {
    if (!form.name || form.name.trim().length < 2) {
      toast.error(t("core.outlets.new"));
      return;
    }

    setBusy(true);
    try {
      toast.loading(t("core.common.pleaseWait"));
      if (modal.mode === "create") {
        await createOutlet(form);
        toast.dismiss();
        toast.success(t("core.outlets.created"));
      } else {
        await updateOutlet(modal.outlet.id, form);
        toast.dismiss();
        toast.success(t("core.outlets.updated"));
      }
      await mutate();
      setModal(null);
    } catch (err) {
      console.error(err);
      toast.dismiss();
      toast.error(err?.response?.data?.message || t("core.common.somethingWentWrong"));
    } finally {
      setBusy(false);
    }
  };

  const handleSetDefault = async (outlet) => {
    try {
      toast.loading(t("core.common.pleaseWait"));
      await setDefaultOutlet(outlet.id);
      toast.dismiss();
      toast.success(t("core.outlets.defaultSet"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.dismiss();
      toast.error(err?.response?.data?.message || t("core.common.somethingWentWrong"));
    }
  };

  const handleToggle = async (outlet, isActive) => {
    try {
      toast.loading(t("core.common.pleaseWait"));
      await setOutletStatus(outlet.id, isActive);
      toast.dismiss();
      toast.success(t("core.outlets.updated"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.dismiss();
      toast.error(err?.response?.data?.message || t("core.common.somethingWentWrong"));
    }
  };

  const handleDelete = async (outlet) => {
    if (!window.confirm(t("core.outlets.deleteConfirm"))) return;
    try {
      toast.loading(t("core.common.pleaseWait"));
      const res = await deleteOutlet(outlet.id);
      toast.dismiss();
      toast.success(res?.data?.data?.deactivated ? t("core.outlets.deactivated") : t("core.outlets.deleted"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.dismiss();
      toast.error(err?.response?.data?.message || t("core.common.somethingWentWrong"));
    }
  };

  const handleSeed = async () => {
    try {
      toast.loading(t("core.common.pleaseWait"));
      await seedDefaultOutlet({ name: "Main Outlet", code: "MAIN" });
      toast.dismiss();
      toast.success(t("core.outlets.seeded"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.dismiss();
      toast.error(err?.response?.data?.message || t("core.common.somethingWentWrong"));
    }
  };

  return (
    <Page className="px-8 py-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-restro-text">{t("core.outlets.title")}</h3>
          <p className="text-sm text-restro-gray mt-1">{t("core.outlets.subtitle")}</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex cursor-pointer items-center gap-2 text-sm text-restro-text">
            <input
              type="checkbox"
              className="checkbox checkbox-sm"
              checked={includeInactive}
              onChange={(e) => setIncludeInactive(e.target.checked)}
            />
            {t("core.outlets.includeInactive")}
          </label>

          <button
            onClick={handleSeed}
            className="text-sm rounded-lg border transition active:scale-95 hover:shadow-lg px-3 py-2 flex items-center gap-1 text-restro-text bg-restro-gray border-restro-border-green hover:bg-restro-button-hover"
          >
            <IconRefresh stroke={iconStroke} /> {t("core.outlets.seed")}
          </button>

          <button
            onClick={openCreate}
            className="text-sm rounded-lg border transition active:scale-95 hover:shadow-lg px-3 py-2 flex items-center gap-1 text-restro-text bg-restro-gray border-restro-border-green hover:bg-restro-button-hover"
          >
            <IconPlus size={22} stroke={iconStroke} /> {t("core.outlets.add")}
          </button>
        </div>
      </div>

      {isLoading ? (
        <div className="mt-10 flex items-center justify-center gap-3 text-restro-text">
          <span className="loading loading-spinner loading-md" />
          <span>{t("core.common.loading")}</span>
        </div>
      ) : error ? (
        <div className="mt-10 rounded-2xl border border-restro-border-green p-8 text-center">
          <p className="text-restro-text">{t("core.outlets.error")}</p>
          <p className="text-xs text-restro-gray mt-2">{error?.message}</p>
          <button
            onClick={() => mutate()}
            className="mt-4 text-sm rounded-lg border px-3 py-2 text-restro-text bg-restro-gray border-restro-border-green hover:bg-restro-button-hover"
          >
            {t("core.common.reset")}
          </button>
        </div>
      ) : !hasOutlets ? (
        <div className="mt-10 rounded-2xl border border-dashed border-restro-border-green p-12 text-center">
          <IconBuildingStore size={42} stroke={iconStroke} className="mx-auto text-restro-gray" />
          <p className="mt-4 text-restro-text">{t("core.outlets.empty")}</p>
          <button
            onClick={openCreate}
            className="mt-4 text-sm rounded-lg border px-3 py-2 text-restro-text bg-restro-gray border-restro-border-green hover:bg-restro-button-hover"
          >
            {t("core.outlets.add")}
          </button>
        </div>
      ) : (
        <div className="mt-8 w-full grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {outlets.map((outlet) => (
            <div
              key={outlet.id}
              className="flex flex-col justify-between gap-4 px-4 py-4 border rounded-2xl text-restro-text border-restro-border-green bg-restro-card-bg"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-lg font-medium">{outlet.name}</p>
                    <p className="text-xs text-restro-gray">
                      {outlet.code || "—"} · {outlet.currency} · {outlet.timezone}
                    </p>
                  </div>
                  {outlet.is_default ? (
                    <span className="badge badge-sm badge-success gap-1">
                      <IconCheck size={12} stroke={iconStroke} /> {t("core.outlets.defaultBadge")}
                    </span>
                  ) : null}
                </div>

                <p className="mt-2 text-xs text-restro-gray">
                  {[outlet.address, outlet.city, outlet.state, outlet.pincode]
                    .filter(Boolean)
                    .join(", ") || "—"}
                </p>

                <div className="mt-4 grid grid-cols-2 gap-3">
                  <div className="rounded-xl bg-restro-bg-gray px-3 py-2">
                    <p className="text-[11px] uppercase text-restro-gray">
                      {t("core.outlets.todayOrders")}
                    </p>
                    <p className="text-lg">{outlet.today_orders ?? 0}</p>
                  </div>
                  <div className="rounded-xl bg-restro-bg-gray px-3 py-2">
                    <p className="text-[11px] uppercase text-restro-gray">
                      {t("core.outlets.todayRevenue")}
                    </p>
                    <p className="text-lg">
                      {outlet.today_revenue_formatted ||
                        outlet.today_revenue_minor ||
                        0}
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  <button
                    title={t("core.common.edit")}
                    onClick={() => openEdit(outlet)}
                    className="w-8 h-8 rounded-full flex items-center justify-center text-restro-text hover:bg-restro-button-hover"
                  >
                    <IconPencil stroke={iconStroke} />
                  </button>
                  <button
                    title={t("core.common.delete")}
                    onClick={() => handleDelete(outlet)}
                    className="w-8 h-8 rounded-full flex items-center justify-center text-restro-red transition active:scale-95 hover:bg-restro-button-hover"
                  >
                    <IconTrash stroke={iconStroke} />
                  </button>
                  {!outlet.is_default ? (
                    <button
                      title={t("core.outlets.setDefault")}
                      onClick={() => handleSetDefault(outlet)}
                      className="px-2 h-8 rounded-full text-xs flex items-center justify-center text-restro-text border border-restro-border-green hover:bg-restro-button-hover"
                    >
                      {t("core.outlets.setDefault")}
                    </button>
                  ) : null}
                </div>

                <label className="relative flex cursor-pointer no-drag items-center">
                  <input
                    type="checkbox"
                    className="sr-only peer"
                    checked={!!outlet.is_active}
                    onChange={(e) => handleToggle(outlet, e.target.checked)}
                  />
                  <div className="w-11 h-6 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-restro-bg-gray after:border after:rounded-full after:h-5 after:w-5 after:transition-all bg-restro-checkbox peer-checked:bg-restro-green" />
                </label>
              </div>
            </div>
          ))}
        </div>
      )}

      {modal ? (
        <dialog className="modal modal-open" open>
          <div className="modal-box overflow-y-visible border border-restro-border-green">
            <h3 className="font-bold text-lg text-restro-text">
              {modal.mode === "create" ? t("core.outlets.new") : t("core.outlets.edit")}
            </h3>

            <div className="my-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-gray-500 text-sm" htmlFor="outlet-name">
                  {t("core.common.name")}
                </label>
                <input
                  id="outlet-name"
                  type="text"
                  className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
                  value={form.name}
                  onChange={setField("name")}
                />
              </div>

              <div>
                <label className="mb-1 block text-gray-500 text-sm" htmlFor="outlet-code">
                  {t("core.common.code")}
                </label>
                <input
                  id="outlet-code"
                  type="text"
                  className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
                  value={form.code}
                  onChange={setField("code")}
                />
              </div>

              <div>
                <label className="mb-1 block text-gray-500 text-sm" htmlFor="outlet-phone">
                  {t("core.common.phone")}
                </label>
                <input
                  id="outlet-phone"
                  type="text"
                  className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
                  value={form.phone}
                  onChange={setField("phone")}
                />
              </div>

              <div className="sm:col-span-2">
                <label className="mb-1 block text-gray-500 text-sm" htmlFor="outlet-address">
                  {t("core.common.address")}
                </label>
                <input
                  id="outlet-address"
                  type="text"
                  className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
                  value={form.address}
                  onChange={setField("address")}
                />
              </div>

              <div>
                <label className="mb-1 block text-gray-500 text-sm" htmlFor="outlet-city">
                  {t("core.common.city")}
                </label>
                <input
                  id="outlet-city"
                  type="text"
                  className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
                  value={form.city}
                  onChange={setField("city")}
                />
              </div>

              <div>
                <label className="mb-1 block text-gray-500 text-sm" htmlFor="outlet-state">
                  {t("core.common.state")}
                </label>
                <input
                  id="outlet-state"
                  type="text"
                  className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
                  value={form.state}
                  onChange={setField("state")}
                />
              </div>

              <div>
                <label className="mb-1 block text-gray-500 text-sm" htmlFor="outlet-country">
                  {t("core.common.country")}
                </label>
                <input
                  id="outlet-country"
                  type="text"
                  className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
                  value={form.country}
                  onChange={setField("country")}
                />
              </div>

              <div>
                <label className="mb-1 block text-gray-500 text-sm" htmlFor="outlet-pincode">
                  {t("core.common.pincode")}
                </label>
                <input
                  id="outlet-pincode"
                  type="text"
                  className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
                  value={form.pincode}
                  onChange={setField("pincode")}
                />
              </div>

              <div>
                <label className="mb-1 block text-gray-500 text-sm" htmlFor="outlet-currency">
                  {t("core.common.currency")}
                </label>
                <input
                  id="outlet-currency"
                  type="text"
                  className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
                  value={form.currency}
                  onChange={setField("currency")}
                />
              </div>

              <div>
                <label className="mb-1 block text-gray-500 text-sm" htmlFor="outlet-timezone">
                  {t("core.common.timezone")}
                </label>
                <input
                  id="outlet-timezone"
                  type="text"
                  className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
                  value={form.timezone}
                  onChange={setField("timezone")}
                />
              </div>

              <div>
                <label
                  className="mb-1 block text-gray-500 text-sm"
                  htmlFor="outlet-business-day"
                >
                  {t("core.common.businessDayStart")}
                </label>
                <input
                  id="outlet-business-day"
                  type="number"
                  min={0}
                  max={23}
                  className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
                  value={form.business_day_start_hour}
                  onChange={setField("business_day_start_hour")}
                />
              </div>

              <div>
                <label className="mb-1 block text-gray-500 text-sm" htmlFor="outlet-gstin">
                  {t("core.common.gstin")}
                </label>
                <input
                  id="outlet-gstin"
                  type="text"
                  className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
                  value={form.gstin}
                  onChange={setField("gstin")}
                />
              </div>

              <div>
                <label className="mb-1 block text-gray-500 text-sm" htmlFor="outlet-fssai">
                  {t("core.common.fssai")}
                </label>
                <input
                  id="outlet-fssai"
                  type="text"
                  className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
                  value={form.fssai_license}
                  onChange={setField("fssai_license")}
                />
              </div>

              <div>
                <label className="mb-1 block text-gray-500 text-sm" htmlFor="outlet-invoice-prefix">
                  {t("core.common.invoicePrefix")}
                </label>
                <input
                  id="outlet-invoice-prefix"
                  type="text"
                  className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
                  value={form.invoice_prefix}
                  onChange={setField("invoice_prefix")}
                />
              </div>

              <div>
                <label className="mb-1 block text-gray-500 text-sm" htmlFor="outlet-token-prefix">
                  {t("core.common.tokenPrefix")}
                </label>
                <input
                  id="outlet-token-prefix"
                  type="text"
                  className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
                  value={form.token_prefix}
                  onChange={setField("token_prefix")}
                />
              </div>
            </div>

            <div className="modal-action">
              <button
                type="button"
                onClick={() => setModal(null)}
                className="rounded-xl transition active:scale-95 border hover:shadow-lg px-4 py-3 text-gray-500 border-restro-border-green bg-restro-card-bg hover:bg-restro-button-hover text-restro-text"
              >
                {t("core.common.cancel")}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleSave}
                className="rounded-xl transition active:scale-95 hover:shadow-lg px-4 py-3 text-white ml-3 border border-restro-border-green bg-restro-green hover:bg-restro-green-button-hover"
              >
                {t("core.common.save")}
              </button>
            </div>
          </div>
        </dialog>
      ) : null}
    </Page>
  );
}
