import React, { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import Page from "../../../components/Page";
import { IconDeviceFloppy, IconPencil, IconPlus, IconTrash, IconStar } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import toast from "react-hot-toast";
import {
  createStation,
  deleteStation,
  deleteDishRoute,
  saveDishRoutes,
  setDefaultStation,
  updateStation,
  useDishRoutes,
  useStations,
} from "./kitchenApi";

const EMPTY_FORM = {
  id: null,
  name: "",
  code: "",
  description: "",
  color: "#22c55e",
  is_bar: false,
  made_on_send: false,
  is_default: false,
  is_active: true,
  sort_order: 100,
  default_prep_seconds: 0,
};

export default function KitchenStationsPage() {
  const { t } = useTranslation();
  const { data: stations, error, isLoading, mutate } = useStations();
  const { data: routes, mutate: mutateRoutes } = useDishRoutes();

  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [routingItemId, setRoutingItemId] = useState("");
  const [routing, setRouting] = useState([]);

  const list = useMemo(() => (Array.isArray(stations) ? stations : []), [stations]);

  useEffect(() => {
    if (routingItemId) {
      const existing = (routes || []).filter((route) => String(route.menu_item_id) === String(routingItemId));
      setRouting(
        existing.map((route) => ({
          station_id: route.station_id,
          priority: route.priority,
          prep_seconds: route.prep_seconds,
        }))
      );
    } else {
      setRouting([]);
    }
  }, [routingItemId, routes]);

  if (isLoading) {
    return <Page className="px-8 py-6">{t("kitchen.loading_message")}</Page>;
  }

  if (error) {
    console.error(error);
    return <Page className="px-8 py-6">{t("kitchen.error_loading_orders")}</Page>;
  }

  const onSave = async () => {
    if (!form.name || !form.code) {
      toast.error(t("kitchen.error_processing_request"));
      return;
    }
    try {
      setSaving(true);
      const payload = {
        name: form.name,
        code: form.code,
        description: form.description || null,
        color: form.color || null,
        is_bar: form.is_bar,
        made_on_send: form.made_on_send,
        is_default: form.is_default,
        is_active: form.is_active,
        sort_order: Number(form.sort_order) || 100,
        default_prep_seconds: Number(form.default_prep_seconds) || 0,
      };
      const res = form.id
        ? await updateStation(form.id, payload)
        : await createStation(payload);
      toast.success(t("kitchen.stations_page.saved"));
      await mutate();
      setForm(EMPTY_FORM);
      return res;
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("kitchen.error_processing_request"));
    } finally {
      setSaving(false);
    }
  };

  const onEdit = (station) => {
    setForm({
      id: station.id,
      name: station.name || "",
      code: station.code || "",
      description: station.description || "",
      color: station.color || "#22c55e",
      is_bar: !!station.is_bar,
      made_on_send: !!station.made_on_send,
      is_default: !!station.is_default,
      is_active: !!station.is_active,
      sort_order: station.sort_order ?? 100,
      default_prep_seconds: station.default_prep_seconds ?? 0,
    });
  };

  const onDelete = async (station) => {
    try {
      await deleteStation(station.id);
      toast.success(t("kitchen.stations_page.deleted"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("kitchen.error_processing_request"));
    }
  };

  const onMakeDefault = async (station) => {
    try {
      await setDefaultStation(station.id);
      toast.success(t("kitchen.stations_page.saved"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("kitchen.error_processing_request"));
    }
  };

  const onSaveRoutes = async () => {
    if (!routingItemId) {
      toast.error(t("kitchen.error_processing_request"));
      return;
    }
    try {
      await saveDishRoutes(Number(routingItemId), routing);
      toast.success(t("kitchen.stations_page.routes_saved"));
      await mutateRoutes();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("kitchen.error_processing_request"));
    }
  };

  const onRemoveRoute = async (routeId) => {
    try {
      await deleteDishRoute(routeId);
      await mutateRoutes();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("kitchen.error_processing_request"));
    }
  };

  const fieldClass =
    "block w-full lg:min-w-96 rounded-lg px-4 py-2 text-restro-text bg-restro-gray border border-restro-border-green focus:outline-restro-button-hover";

  return (
    <Page className="px-8 py-6">
      <h3 className="text-3xl font-light">{t("kitchen.stations_page.title")}</h3>
      <p className="text-sm text-gray-500 mt-1">{t("kitchen.stations_page.subtitle")}</p>

      <div className="mt-6 grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* list */}
        <div>
          {list.length === 0 && (
            <div className="text-sm text-gray-500">{t("kitchen.stations_page.no_stations")}</div>
          )}
          <div className="flex flex-col gap-3">
            {list.map((station) => (
              <div
                key={station.id}
                className="border border-restro-border-green rounded-2xl px-4 py-3 flex items-center justify-between"
              >
                <div className="flex items-center gap-3">
                  <span
                    className="w-3 h-8 rounded-full"
                    style={{ backgroundColor: station.color || "#22c55e" }}
                  />
                  <div>
                    <p className="font-bold flex items-center gap-2">
                      {station.name}
                      <span className="text-xs font-normal text-gray-500">({station.code})</span>
                      {!!station.is_default && (
                        <span className="badge badge-sm badge-success">
                          {t("kitchen.stations_page.default_badge")}
                        </span>
                      )}
                      {!!station.is_bar && (
                        <span className="badge badge-sm badge-info">BAR</span>
                      )}
                      {!!station.made_on_send && (
                        <span className="badge badge-sm badge-warning">MADE ON SEND</span>
                      )}
                      {!station.is_active && (
                        <span className="badge badge-sm badge-ghost">OFF</span>
                      )}
                    </p>
                    {station.description && (
                      <p className="text-sm text-gray-500">{station.description}</p>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {!station.is_default && (
                    <button
                      onClick={() => onMakeDefault(station)}
                      className="btn btn-sm border border-restro-border-green bg-transparent"
                      title={t("kitchen.stations_page.is_default")}
                    >
                      <IconStar size={16} stroke={iconStroke} />
                    </button>
                  )}
                  <button
                    onClick={() => onEdit(station)}
                    className="btn btn-sm border border-restro-border-green bg-transparent"
                  >
                    <IconPencil size={16} stroke={iconStroke} />
                  </button>
                  <button
                    onClick={() => onDelete(station)}
                    className="btn btn-sm border border-red-400 text-red-500 bg-transparent"
                  >
                    <IconTrash size={16} stroke={iconStroke} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* form */}
        <div className="text-gray-500 text-sm">
          <div className="w-full lg:min-w-96">
            <label htmlFor="stationName" className="block mb-1">
              {t("kitchen.stations_page.name")}
            </label>
            <input
              id="stationName"
              className={fieldClass}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>

          <div className="mt-4 w-full lg:min-w-96">
            <label htmlFor="stationCode" className="block mb-1">
              {t("kitchen.stations_page.code")}
            </label>
            <input
              id="stationCode"
              className={fieldClass}
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
            />
          </div>

          <div className="mt-4 w-full lg:min-w-96">
            <label htmlFor="stationDescription" className="block mb-1">
              {t("kitchen.stations_page.description")}
            </label>
            <input
              id="stationDescription"
              className={fieldClass}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
          </div>

          <div className="mt-4 w-full lg:min-w-96">
            <label htmlFor="stationColor" className="block mb-1">
              {t("kitchen.stations_page.color")}
            </label>
            <input
              id="stationColor"
              type="color"
              className={fieldClass}
              value={form.color}
              onChange={(e) => setForm({ ...form, color: e.target.value })}
            />
          </div>

          <div className="mt-4 w-full lg:min-w-96">
            <label htmlFor="stationPrep" className="block mb-1">
              {t("kitchen.stations_page.default_prep_seconds")}
            </label>
            <input
              id="stationPrep"
              type="number"
              min="0"
              className={fieldClass}
              value={form.default_prep_seconds}
              onChange={(e) => setForm({ ...form, default_prep_seconds: e.target.value })}
            />
          </div>

          <div className="mt-4 w-full lg:min-w-96 flex items-center justify-between">
            <label htmlFor="stationIsBar" className="flex items-center gap-2">
              {t("kitchen.stations_page.is_bar")}
            </label>
            <input
              id="stationIsBar"
              type="checkbox"
              className="checkbox"
              checked={form.is_bar}
              onChange={(e) => setForm({ ...form, is_bar: e.target.checked })}
            />
          </div>

          <div className="mt-4 w-full lg:min-w-96 flex items-center justify-between">
            <label htmlFor="stationMadeOnSend" className="flex items-center gap-2">
              {t("kitchen.stations_page.made_on_send")}
            </label>
            <input
              id="stationMadeOnSend"
              type="checkbox"
              className="checkbox"
              checked={form.made_on_send}
              onChange={(e) => setForm({ ...form, made_on_send: e.target.checked })}
            />
          </div>

          <div className="mt-4 w-full lg:min-w-96 flex items-center justify-between">
            <label htmlFor="stationIsDefault" className="flex items-center gap-2">
              {t("kitchen.stations_page.is_default")}
            </label>
            <input
              id="stationIsDefault"
              type="checkbox"
              className="checkbox"
              checked={form.is_default}
              onChange={(e) => setForm({ ...form, is_default: e.target.checked })}
            />
          </div>

          <button
            onClick={onSave}
            disabled={saving}
            className="text-white w-full lg:min-w-96 transition active:scale-95 rounded-xl px-4 py-2 mt-6 bg-restro-green hover:bg-restro-green-button-hover"
          >
            <IconDeviceFloppy size={18} stroke={iconStroke} /> {form.id ? t("kitchen.stations_page.edit") : t("kitchen.stations_page.add")}
          </button>
        </div>
      </div>

      {/* dish routing */}
      <div className="mt-10">
        <h4 className="text-xl font-light">{t("kitchen.stations_page.routes_title")}</h4>
        <p className="text-sm text-gray-500 mt-1">{t("kitchen.stations_page.routes_subtitle")}</p>
        <p className="text-xs text-gray-400 mt-1">{t("kitchen.stations_page.fallback_hint")}</p>

        <div className="mt-4 flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="routingItem" className="block mb-1 text-sm">
              {t("kitchen.stations_page.menu_item_id")}
            </label>
            <input
              id="routingItem"
              type="number"
              min="1"
              className={fieldClass}
              value={routingItemId}
              onChange={(e) => setRoutingItemId(e.target.value)}
            />
          </div>

          {list.map((station) => {
            const current = routing.find((entry) => Number(entry.station_id) === Number(station.id));
            return (
              <div key={station.id} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  className="checkbox"
                  checked={!!current}
                  onChange={(e) => {
                    const next = e.target.checked
                      ? [
                          ...routing,
                          { station_id: station.id, priority: 100, prep_seconds: null },
                        ]
                      : routing.filter((entry) => Number(entry.station_id) !== Number(station.id));
                    setRouting(next);
                  }}
                />
                <span className="text-sm">{station.name}</span>
              </div>
            );
          })}

          <button
            onClick={onSaveRoutes}
            className="text-white transition active:scale-95 rounded-xl px-4 py-2 bg-restro-green hover:bg-restro-green-button-hover"
          >
            {t("kitchen.stations_page.assign")}
          </button>
        </div>

        <div className="mt-6 flex flex-col gap-2">
          {(routes || []).map((route) => (
            <div
              key={route.id}
              className="border border-restro-border-green rounded-xl px-4 py-2 flex items-center justify-between text-sm"
            >
              <span>
                {route.item_title || `#${route.menu_item_id}`} → {route.station_name} ({route.station_code})
              </span>
              <div className="flex items-center gap-3">
                <span className="text-gray-500">
                  {t("kitchen.stations_page.priority")}: {route.priority}
                </span>
                <button
                  onClick={() => onRemoveRoute(route.id)}
                  className="btn btn-xs border border-red-400 text-red-500 bg-transparent"
                >
                  {t("kitchen.stations_page.remove_route")}
                </button>
              </div>
            </div>
          ))}
          {(!routes || routes.length === 0) && (
            <div className="text-sm text-gray-500">{t("kitchen.stations_page.no_routes")}</div>
          )}
        </div>
      </div>
    </Page>
  );
}
