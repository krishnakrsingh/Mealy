import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import Page from "../../../components/Page";
import { IconDeviceFloppy } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import toast from "react-hot-toast";
import { saveKdsSettings, useKdsSettings, useStations } from "./kitchenApi";

const DEFAULTS = {
  station_id: null,
  wait_warn_minutes: 10,
  wait_critical_minutes: 20,
  sound_enabled: true,
  sound_on_ready: false,
  voice_announcements: false,
  auto_bump: false,
  show_notes: true,
  group_by_station: true,
  auto_refresh_seconds: 10,
  tally_view: true,
  show_prep_estimate: true,
};

export default function KdsSettingsPage() {
  const { t } = useTranslation();
  const { data: settings, isLoading, mutate } = useKdsSettings();
  const { data: stations } = useStations();
  const [form, setForm] = useState(DEFAULTS);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (settings) {
      setForm({
        ...DEFAULTS,
        ...settings,
        station_id: settings.station_id ?? null,
      });
    }
  }, [settings]);

  if (isLoading) {
    return <Page className="px-8 py-6">{t("kitchen.loading_message")}</Page>;
  }

  const fieldClass =
    "block w-full lg:min-w-96 rounded-lg px-4 py-2 text-restro-text bg-restro-gray border border-restro-border-green focus:outline-restro-button-hover";

  const onSave = async () => {
    try {
      setSaving(true);
      await saveKdsSettings({
        ...form,
        station_id: form.station_id ? Number(form.station_id) : null,
        wait_warn_minutes: Number(form.wait_warn_minutes) || 0,
        wait_critical_minutes: Number(form.wait_critical_minutes) || 0,
        auto_refresh_seconds: Number(form.auto_refresh_seconds) || 0,
      });
      toast.success(t("kitchen.kds_settings_page.saved"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("kitchen.error_processing_request"));
    } finally {
      setSaving(false);
    }
  };

  const toggle = (key) => (e) => setForm({ ...form, [key]: e.target.checked });

  return (
    <Page className="px-8 py-6">
      <h3 className="text-3xl font-light">{t("kitchen.kds_settings_page.title")}</h3>
      <p className="text-sm text-gray-500 mt-1">{t("kitchen.kds_settings_page.subtitle")}</p>

      <div className="mt-6 text-gray-500 text-sm">
        <div className="w-full lg:min-w-96">
          <label htmlFor="settingsStation" className="block mb-1">
            {t("kitchen.kds_settings_page.station")}
          </label>
          <select
            id="settingsStation"
            className={fieldClass}
            value={form.station_id ?? ""}
            onChange={(e) =>
              setForm({ ...form, station_id: e.target.value ? Number(e.target.value) : null })
            }
          >
            <option value="">{t("kitchen.kds.all_stations")}</option>
            {(stations || []).map((station) => (
              <option key={station.id} value={station.id}>
                {station.name}
              </option>
            ))}
          </select>
        </div>

        <div className="mt-4 w-full lg:min-w-96">
          <label htmlFor="warnMinutes" className="block mb-1">
            {t("kitchen.kds_settings_page.wait_warn_minutes")}
          </label>
          <input
            id="warnMinutes"
            type="number"
            min="0"
            className={fieldClass}
            value={form.wait_warn_minutes}
            onChange={(e) => setForm({ ...form, wait_warn_minutes: e.target.value })}
          />
        </div>

        <div className="mt-4 w-full lg:min-w-96">
          <label htmlFor="criticalMinutes" className="block mb-1">
            {t("kitchen.kds_settings_page.wait_critical_minutes")}
          </label>
          <input
            id="criticalMinutes"
            type="number"
            min="0"
            className={fieldClass}
            value={form.wait_critical_minutes}
            onChange={(e) => setForm({ ...form, wait_critical_minutes: e.target.value })}
          />
        </div>

        <div className="mt-4 w-full lg:min-w-96">
          <label htmlFor="autoRefresh" className="block mb-1">
            {t("kitchen.kds_settings_page.auto_refresh_seconds")}
          </label>
          <input
            id="autoRefresh"
            type="number"
            min="0"
            className={fieldClass}
            value={form.auto_refresh_seconds}
            onChange={(e) => setForm({ ...form, auto_refresh_seconds: e.target.value })}
          />
        </div>

        <div className="mt-4 w-full lg:min-w-96 flex items-center justify-between">
          <label htmlFor="soundEnabled" className="flex items-center gap-2">
            {t("kitchen.kds_settings_page.sound_enabled")}
          </label>
          <input
            id="soundEnabled"
            type="checkbox"
            className="checkbox"
            checked={!!form.sound_enabled}
            onChange={toggle("sound_enabled")}
          />
        </div>

        <div className="mt-4 w-full lg:min-w-96 flex items-center justify-between">
          <label htmlFor="soundOnReady" className="flex items-center gap-2">
            {t("kitchen.kds_settings_page.sound_on_ready")}
          </label>
          <input
            id="soundOnReady"
            type="checkbox"
            className="checkbox"
            checked={!!form.sound_on_ready}
            onChange={toggle("sound_on_ready")}
          />
        </div>

        <div className="mt-4 w-full lg:min-w-96 flex items-center justify-between">
          <label htmlFor="voiceAnnouncements" className="flex items-center gap-2">
            {t("kitchen.kds_settings_page.voice_announcements")}
          </label>
          <input
            id="voiceAnnouncements"
            type="checkbox"
            className="checkbox"
            checked={!!form.voice_announcements}
            onChange={toggle("voice_announcements")}
          />
        </div>

        <div className="mt-4 w-full lg:min-w-96 flex items-center justify-between">
          <label htmlFor="autoBump" className="flex items-center gap-2">
            {t("kitchen.kds_settings_page.auto_bump")}
          </label>
          <input
            id="autoBump"
            type="checkbox"
            className="checkbox"
            checked={!!form.auto_bump}
            onChange={toggle("auto_bump")}
          />
        </div>

        <div className="mt-4 w-full lg:min-w-96 flex items-center justify-between">
          <label htmlFor="showNotes" className="flex items-center gap-2">
            {t("kitchen.kds_settings_page.show_notes")}
          </label>
          <input
            id="showNotes"
            type="checkbox"
            className="checkbox"
            checked={!!form.show_notes}
            onChange={toggle("show_notes")}
          />
        </div>

        <div className="mt-4 w-full lg:min-w-96 flex items-center justify-between">
          <label htmlFor="groupByStation" className="flex items-center gap-2">
            {t("kitchen.kds_settings_page.group_by_station")}
          </label>
          <input
            id="groupByStation"
            type="checkbox"
            className="checkbox"
            checked={!!form.group_by_station}
            onChange={toggle("group_by_station")}
          />
        </div>

        <div className="mt-4 w-full lg:min-w-96 flex items-center justify-between">
          <label htmlFor="tallyView" className="flex items-center gap-2">
            {t("kitchen.kds_settings_page.tally_view")}
          </label>
          <input
            id="tallyView"
            type="checkbox"
            className="checkbox"
            checked={!!form.tally_view}
            onChange={toggle("tally_view")}
          />
        </div>

        <div className="mt-4 w-full lg:min-w-96 flex items-center justify-between">
          <label htmlFor="showPrepEstimate" className="flex items-center gap-2">
            {t("kitchen.kds_settings_page.show_prep_estimate")}
          </label>
          <input
            id="showPrepEstimate"
            type="checkbox"
            className="checkbox"
            checked={!!form.show_prep_estimate}
            onChange={toggle("show_prep_estimate")}
          />
        </div>

        <button
          onClick={onSave}
          disabled={saving}
          className="text-white w-full lg:min-w-96 transition active:scale-95 rounded-xl px-4 py-2 mt-6 bg-restro-green hover:bg-restro-green-button-hover"
        >
          <IconDeviceFloppy size={18} stroke={iconStroke} /> {t("print_settings.save")}
        </button>
      </div>
    </Page>
  );
}
