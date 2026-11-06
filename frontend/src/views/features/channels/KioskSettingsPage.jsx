/**
 * Kiosk settings — the switches of the channels.
 *
 * The kiosk is a self service screen at the entrance of the restaurant. The
 * waiter mode gives the waiters their own tablet workflow and the touch mode
 * turns the register into a big-button interface.
 */

import React, { useEffect, useState } from "react";
import { IconDeviceTabletBolt } from "@tabler/icons-react";
import Page from "../../../components/Page";
import { ErrorState, LoadingState, Toggle } from "../../../components/ui";
import { iconStroke } from "../../../config/config";
import toast from "react-hot-toast";
import { useChannelsTranslation } from "../../../i18n/features/channels";
import { saveChannelSettings, useChannelSettings } from "./api";

export default function KioskSettingsPage({ embedded = false }) {
  const { t } = useChannelsTranslation();
  const { data: settings, error, isLoading, mutate } = useChannelSettings();

  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!settings || form) return;
    setForm({
      kiosk_mode: Boolean(settings.kiosk_mode),
      waiter_mode: Boolean(settings.waiter_mode),
      touch_mode: Boolean(settings.touch_mode),
      kiosk_code: settings.kiosk_code || "",
      kiosk_session_ttl_minutes: settings.kiosk_session_ttl_minutes ?? 30,
      kiosk_idle_timeout_seconds: settings.kiosk_idle_timeout_seconds ?? 90,
    });
  }, [settings, form]);

  const save = async () => {
    setBusy(true);
    try {
      await saveChannelSettings(form);
      toast.success(t("channels.kiosk.saved"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("channels.common.error"));
    } finally {
      setBusy(false);
    }
  };

  const body = (
    <>
      <div className="mb-4">
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground">
          {t("channels.kiosk.title")}
        </h1>
        <p className="mt-1 text-sm text-restro-text">{t("channels.kiosk.subtitle")}</p>
      </div>

      {isLoading || !form ? (
        <LoadingState label={t("channels.common.loading")} />
      ) : error ? (
        <ErrorState
          title={t("channels.common.load_error")}
          description={error?.response?.data?.message || null}
          onRetry={mutate}
        />
      ) : (
        <div className="flex max-w-2xl flex-col gap-5">
          <div className="rounded-2xl border border-restro-border-green p-4">
            <Toggle
              id="kiosk-mode"
              checked={form.kiosk_mode}
              onChange={(checked) => setForm({ ...form, kiosk_mode: checked })}
              label={t("channels.kiosk.enable")}
              description={t("channels.kiosk.subtitle")}
            />

            {form.kiosk_mode ? (
              <div className="mt-4 flex flex-col gap-4">
                <label className="flex flex-col gap-1 text-sm font-semibold text-foreground">
                  {t("channels.kiosk.code")}
                  <input
                    type="text"
                    value={form.kiosk_code}
                    onChange={(event) => setForm({ ...form, kiosk_code: event.target.value })}
                    className="rounded-xl border border-restro-border-green bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
                  />
                  <span className="text-xs font-normal text-restro-text">
                    {t("channels.kiosk.code_hint")}
                  </span>
                </label>

                <label className="flex flex-col gap-1 text-sm font-semibold text-foreground">
                  {t("channels.kiosk.ttl")}
                  <input
                    type="number"
                    min="1"
                    max="1440"
                    value={form.kiosk_session_ttl_minutes}
                    onChange={(event) =>
                      setForm({ ...form, kiosk_session_ttl_minutes: Number(event.target.value) })
                    }
                    className="w-40 rounded-xl border border-restro-border-green bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
                  />
                </label>

                <label className="flex flex-col gap-1 text-sm font-semibold text-foreground">
                  {t("channels.kiosk.idle")}
                  <input
                    type="number"
                    min="15"
                    max="3600"
                    value={form.kiosk_idle_timeout_seconds}
                    onChange={(event) =>
                      setForm({ ...form, kiosk_idle_timeout_seconds: Number(event.target.value) })
                    }
                    className="w-40 rounded-xl border border-restro-border-green bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
                  />
                </label>
              </div>
            ) : null}
          </div>

          <div className="rounded-2xl border border-restro-border-green p-4">
            <Toggle
              id="waiter-mode"
              checked={form.waiter_mode}
              onChange={(checked) => setForm({ ...form, waiter_mode: checked })}
              label={t("channels.kiosk.waiter_mode")}
              description={t("channels.kiosk.waiter_hint")}
            />
          </div>

          <div className="rounded-2xl border border-restro-border-green p-4">
            <Toggle
              id="touch-mode"
              checked={form.touch_mode}
              onChange={(checked) => setForm({ ...form, touch_mode: checked })}
              label={t("channels.kiosk.touch_mode")}
              description={t("channels.kiosk.touch_hint")}
            />
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={save}
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-xl bg-restro-green px-4 py-2 text-sm font-bold text-white transition hover:bg-restro-green-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green disabled:opacity-50"
            >
              <IconDeviceTabletBolt size={18} stroke={iconStroke} aria-hidden="true" />
              {t("channels.common.save")}
            </button>
          </div>
        </div>
      )}
    </>
  );

  if (embedded) return body;
  return <Page className="px-4 py-3">{body}</Page>;
}
