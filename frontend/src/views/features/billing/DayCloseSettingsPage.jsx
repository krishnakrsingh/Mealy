import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import useSWR from "swr";
import { toast } from "react-hot-toast";
import Page from "../../../components/Page";
import "../../../i18n/features/billing";
import { fetcher, formatMinor, errorMessage } from "./api";
import ApiClient from "../../../helpers/ApiClient";
import {
  Card,
  ErrorState,
  Field,
  GhostButton,
  LoadingState,
  PrimaryButton,
  inputClass,
} from "./ui";

/**
 * Closing cycle settings + enforcement + carry-forward (features 3.5, 3.7,
 * 3.10) and the auto clock-out threshold (3.13).
 */
export default function DayCloseSettingsPage() {
  const { t } = useTranslation("billing");

  const { data, error, isLoading, mutate } = useSWR("/closing-cycles/config", fetcher);
  const { data: preview, mutate: mutatePreview } = useSWR("/closing-cycles/preview", fetcher);
  const { data: opening, mutate: mutateOpening } = useSWR("/closing-cycles/opening-balance", fetcher);

  const [busy, setBusy] = useState(false);

  const config = data?.data || null;
  const [form, setForm] = useState(null);
  const [lastRun, setLastRun] = useState(null);

  const value = form || config
    ? {
        start_time: "23:00:00",
        end_time: "01:00:00",
        cross_midnight: 1,
        enforce_block: 1,
        auto_close_enabled: 1,
        auto_close_payment_method_id: null,
        auto_close_print: 0,
        carry_forward_enabled: 1,
        idle_clockout_minutes: 0,
        outlet_id: null,
        ...config,
        ...(form || {}),
      }
    : null;

  const setField = (key, next) => setForm({ ...(form || {}), [key]: next });

  const save = async () => {
    setBusy(true);
    try {
      await ApiClient.put("/closing-cycles/config", {
        outlet_id: value.outlet_id ? Number(value.outlet_id) : null,
        start_time: String(value.start_time).slice(0, 5),
        end_time: String(value.end_time).slice(0, 5),
        cross_midnight: Number(value.cross_midnight) === 1,
        enforce_block: Number(value.enforce_block) === 1,
        auto_close_enabled: Number(value.auto_close_enabled) === 1,
        auto_close_payment_method_id: value.auto_close_payment_method_id
          ? Number(value.auto_close_payment_method_id)
          : null,
        auto_close_print: Number(value.auto_close_print) === 1,
        carry_forward_enabled: Number(value.carry_forward_enabled) === 1,
        idle_clockout_minutes: Number(value.idle_clockout_minutes || 0),
      });
      toast.success(t("day_close_settings.saved"));
      setForm(null);
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusy(false);
    }
  };

  const startClosing = async () => {
    setBusy(true);
    try {
      await ApiClient.post("/closing-cycles/start-closing", {
        outlet_id: value?.outlet_id ? Number(value.outlet_id) : null,
      });
      toast.success(t("day_close_settings.closing_started"));
      mutatePreview();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusy(false);
    }
  };

  const runAutoClose = async (dryRun) => {
    setBusy(true);
    try {
      const { data: result } = await ApiClient.post("/closing-cycles/complete-close", {
        outlet_id: value?.outlet_id ? Number(value.outlet_id) : null,
        dry_run: dryRun,
      });
      const run = result?.data?.auto_close || {};
      setLastRun({
        count: run.checks_closed ?? 0,
        amount: formatMinor(run.total_minor ?? 0),
        dry_run: !!dryRun,
      });
      if (!dryRun) mutatePreview();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusy(false);
    }
  };

  if (isLoading) return <Page><LoadingState label={t("common.loading")} /></Page>;
  if (error) {
    return (
      <Page>
        <ErrorState label={t("day_close_settings.load_error")} onRetry={() => mutate()} />
      </Page>
    );
  }

  const balance = opening?.data || null;
  const previewData = preview?.data || null;

  return (
    <Page>
      <div className="mb-6">
        <h3 className="text-2xl text-restro-text">{t("day_close_settings.title")}</h3>
        <p className="text-sm text-gray-500">{t("day_close_settings.subtitle")}</p>
      </div>

      <Card title={t("day_close_settings.title")}>
        {value ? (
          <div className="grid gap-4 md:grid-cols-3">
            <Field label={t("day_close_settings.outlet_id")}>
              <input
                type="number"
                min="1"
                className={inputClass}
                value={value.outlet_id || ""}
                onChange={(e) => setField("outlet_id", e.target.value)}
              />
            </Field>
            <Field label={t("day_close_settings.start_time")}>
              <input
                type="time"
                className={inputClass}
                value={String(value.start_time || "").slice(0, 5)}
                onChange={(e) => setField("start_time", e.target.value)}
              />
            </Field>
            <Field label={t("day_close_settings.end_time")}>
              <input
                type="time"
                className={inputClass}
                value={String(value.end_time || "").slice(0, 5)}
                onChange={(e) => setField("end_time", e.target.value)}
              />
            </Field>
            <Check label={t("day_close_settings.cross_midnight")} checked={Number(value.cross_midnight) === 1} onChange={(v) => setField("cross_midnight", v)} />
            <Check label={t("day_close_settings.enforce_block")} checked={Number(value.enforce_block) === 1} onChange={(v) => setField("enforce_block", v)} hint={t("day_close_settings.enforce_block_hint")} />
            <Check label={t("day_close_settings.auto_close_enabled")} checked={Number(value.auto_close_enabled) === 1} onChange={(v) => setField("auto_close_enabled", v)} />
            <Field label={t("day_close_settings.auto_close_payment_method_id")}>
              <input
                type="number"
                min="1"
                className={inputClass}
                value={value.auto_close_payment_method_id || ""}
                onChange={(e) => setField("auto_close_payment_method_id", e.target.value)}
              />
            </Field>
            <Check label={t("day_close_settings.auto_close_print")} checked={Number(value.auto_close_print) === 1} onChange={(v) => setField("auto_close_print", v)} />
            <Check label={t("day_close_settings.carry_forward_enabled")} checked={Number(value.carry_forward_enabled) === 1} onChange={(v) => setField("carry_forward_enabled", v)} />
            <Field label={t("day_close_settings.idle_clockout_minutes")}>
              <input
                type="number"
                min="0"
                className={inputClass}
                value={value.idle_clockout_minutes || 0}
                onChange={(e) => setField("idle_clockout_minutes", e.target.value)}
              />
            </Field>
            <div className="flex items-end">
              <PrimaryButton type="button" disabled={busy} onClick={save}>
                {t("common.save")}
              </PrimaryButton>
            </div>
          </div>
        ) : null}
      </Card>

      <Card title={t("day_close_settings.preview_title")}>
        <div className="flex flex-wrap items-end gap-3">
          <GhostButton type="button" onClick={() => mutatePreview()}>
            {t("common.refresh")}
          </GhostButton>
          <GhostButton type="button" disabled={busy} onClick={startClosing}>
            {t("day_close_settings.start_closing")}
          </GhostButton>
          <GhostButton type="button" disabled={busy} onClick={() => runAutoClose(true)}>
            {t("day_close_settings.dry_run")}
          </GhostButton>
          <PrimaryButton type="button" disabled={busy} onClick={() => runAutoClose(false)}>
            {t("day_close_settings.complete_close")}
          </PrimaryButton>
        </div>
        <p className="mt-3 text-sm text-restro-text">
          {previewData
            ? previewData.count > 0
              ? t("day_close_settings.preview_count", {
                  count: previewData.count,
                  amount: formatMinor(Math.round(Number(previewData.total_amount || 0) * 100)),
                })
              : t("day_close_settings.preview_none")
            : null}
        </p>
        {lastRun ? (
          <p className="mt-1 text-sm text-gray-500">
            {t("day_close_settings.auto_close_result", { count: lastRun.count, amount: lastRun.amount })}
            {lastRun.dry_run ? ` (${t("day_close_settings.dry_run")})` : ""}
          </p>
        ) : null}
      </Card>

      <Card title={t("day_close_settings.opening_balance_title")} actions={
        <GhostButton type="button" onClick={() => mutateOpening()}>
          {t("common.refresh")}
        </GhostButton>
      }>
        {balance && Number(balance.opening_float) > 0 ? (
          <div className="grid gap-4 md:grid-cols-3">
            <Stat label={t("day_close_settings.business_date")} value={String(balance.business_date || "").slice(0, 10)} />
            <Stat label={t("day_close_settings.opening_float")} value={Number(balance.opening_float || 0).toFixed(2)} />
            <Stat label={t("day_close_settings.prior_variance")} value={Number(balance.prior_variance || 0).toFixed(2)} />
          </div>
        ) : (
          <p className="text-sm text-gray-500">{t("day_close_settings.opening_balance_none")}</p>
        )}
      </Card>
    </Page>
  );
}

function Check({ label, checked, onChange, hint = null }) {
  return (
    <label className="block rounded-xl border border-restro-border-green p-3">
      <span className="flex items-center gap-2 text-sm text-restro-text">
        <input
          type="checkbox"
          className="toggle toggle-sm"
          checked={checked}
          onChange={(e) => onChange(e.target.checked ? 1 : 0)}
        />
        {label}
      </span>
      {hint ? <span className="mt-1 block text-xs text-gray-500">{hint}</span> : null}
    </label>
  );
}

function Stat({ label, value }) {
  return (
    <div className="rounded-xl border border-restro-border-green p-3">
      <p className="text-xs text-gray-500">{label}</p>
      <p className="text-lg font-semibold text-restro-text">{value}</p>
    </div>
  );
}
