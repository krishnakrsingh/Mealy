import React, { useEffect, useState } from "react";
import Page from "../../../components/Page";
import toast from "react-hot-toast";
import { IconLoader2, IconRefresh, IconSettings } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useAiTranslation } from "../../../i18n/features/ai";
import {
  errorMessage,
  updateAiSettings,
  useAiHealth,
  useAiSettings,
  useAiUsage,
} from "./api";
import { Card, EmptyState, ErrorState, Field, LoadingState, SimpleTable, StatusBadge } from "./ui";

/** Format a token count. */
function formatTokens(value) {
  const amount = Number(value || 0);
  if (!Number.isFinite(amount)) return "—";
  if (amount >= 1000000) return `${(amount / 1000000).toFixed(2)}M`;
  if (amount >= 1000) return `${(amount / 1000).toFixed(1)}k`;
  return String(amount);
}

export default function AiUsagePage() {
  const { t } = useAiTranslation();
  const { usage, error, isLoading, mutate } = useAiUsage();
  const { health } = useAiHealth();
  const { settings, mutate: mutateSettings } = useAiSettings();

  const [form, setForm] = useState({
    is_enabled: false,
    daily_call_limit: 200,
    daily_token_limit: 200000,
    monthly_call_limit: 4000,
    monthly_token_limit: 4000000,
  });
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!settings) return;
    setForm({
      is_enabled: Boolean(settings.is_enabled),
      daily_call_limit: settings.daily_call_limit ?? 200,
      daily_token_limit: settings.daily_token_limit ?? 200000,
      monthly_call_limit: settings.monthly_call_limit ?? 4000,
      monthly_token_limit: settings.monthly_token_limit ?? 4000000,
    });
  }, [settings]);

  const handleSave = async (event) => {
    event.preventDefault();
    setIsSaving(true);

    try {
      await updateAiSettings({
        is_enabled: form.is_enabled,
        daily_call_limit: Number(form.daily_call_limit),
        daily_token_limit: Number(form.daily_token_limit),
        monthly_call_limit: Number(form.monthly_call_limit),
        monthly_token_limit: Number(form.monthly_token_limit),
      });
      toast.success(t("ai.usage.saved"));
      await Promise.all([mutateSettings(), mutate()]);
    } catch (requestError) {
      toast.error(errorMessage(requestError, t("ai.common.error")));
    } finally {
      setIsSaving(false);
    }
  };

  const quota = usage?.quota;

  return (
    <Page className="px-8 py-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-restro-text">{t("ai.usage.title")}</h3>
          <p className="mt-1 text-sm text-restro-gray">{t("ai.usage.subtitle")}</p>
        </div>
        <button
          type="button"
          onClick={() => mutate()}
          className="flex items-center gap-2 rounded-lg border border-restro-border-green bg-restro-bg-gray px-3 py-2 text-sm font-semibold text-restro-text"
        >
          <IconRefresh size={16} stroke={iconStroke} />
          {t("ai.common.refresh")}
        </button>
      </div>

      {isLoading ? (
        <LoadingState label={t("ai.common.loading")} />
      ) : error ? (
        <ErrorState message={t("ai.usage.error")} onRetry={mutate} />
      ) : (
        <div className="mt-6 space-y-6">
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            <Card title={t("ai.usage.quotaTitle")}>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <p className="text-xs text-restro-text">{t("ai.usage.daily")}</p>
                  <p className="mt-1 text-lg font-bold text-foreground">
                    {quota?.usage?.daily?.calls ?? 0} / {quota?.limits?.dailyCalls || t("ai.usage.unlimited")}
                  </p>
                  <p className="text-xs text-restro-gray">
                    {formatTokens(quota?.usage?.daily?.tokens)} {t("ai.usage.tokens")}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-restro-text">{t("ai.usage.monthly")}</p>
                  <p className="mt-1 text-lg font-bold text-foreground">
                    {quota?.usage?.monthly?.calls ?? 0} / {quota?.limits?.monthlyCalls || t("ai.usage.unlimited")}
                  </p>
                  <p className="text-xs text-restro-gray">
                    {formatTokens(quota?.usage?.monthly?.tokens)} {t("ai.usage.tokens")}
                  </p>
                </div>
              </div>

              <div className="mt-4">
                <p className="text-xs font-semibold text-restro-text">{t("ai.usage.health")}</p>
                <div className="mt-1">
                  <StatusBadge value={health?.status || "unknown"} />
                </div>
                {health?.message && (
                  <p className="mt-1 text-xs text-restro-gray">{health.message}</p>
                )}
              </div>
            </Card>

            <Card title={t("ai.usage.quotaTitle")}>
              <form onSubmit={handleSave} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex items-center gap-2 text-sm text-restro-text sm:col-span-2">
                  <input
                    type="checkbox"
                    className="toggle toggle-sm"
                    checked={form.is_enabled}
                    onChange={(event) => setForm({ ...form, is_enabled: event.target.checked })}
                  />
                  {t("ai.usage.enabled")}
                </label>

                <Field label={t("ai.usage.dailyCalls")}>
                  <input
                    type="number"
                    min="0"
                    className="input input-bordered input-sm w-full bg-transparent"
                    value={form.daily_call_limit}
                    onChange={(event) => setForm({ ...form, daily_call_limit: event.target.value })}
                  />
                </Field>
                <Field label={t("ai.usage.dailyTokens")}>
                  <input
                    type="number"
                    min="0"
                    className="input input-bordered input-sm w-full bg-transparent"
                    value={form.daily_token_limit}
                    onChange={(event) => setForm({ ...form, daily_token_limit: event.target.value })}
                  />
                </Field>
                <Field label={t("ai.usage.monthlyCalls")}>
                  <input
                    type="number"
                    min="0"
                    className="input input-bordered input-sm w-full bg-transparent"
                    value={form.monthly_call_limit}
                    onChange={(event) => setForm({ ...form, monthly_call_limit: event.target.value })}
                  />
                </Field>
                <Field label={t("ai.usage.monthlyTokens")}>
                  <input
                    type="number"
                    min="0"
                    className="input input-bordered input-sm w-full bg-transparent"
                    value={form.monthly_token_limit}
                    onChange={(event) => setForm({ ...form, monthly_token_limit: event.target.value })}
                  />
                </Field>

                <div className="sm:col-span-2">
                  <button
                    type="submit"
                    disabled={isSaving}
                    className="inline-flex items-center gap-2 rounded-lg bg-restro-green px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
                  >
                    {isSaving ? (
                      <IconLoader2 className="animate-spin" size={16} stroke={iconStroke} />
                    ) : (
                      <IconSettings size={16} stroke={iconStroke} />
                    )}
                    {t("ai.usage.save")}
                  </button>
                </div>
              </form>
            </Card>
          </div>

          <Card title={t("ai.usage.recentCalls")}>
            {!usage?.calls?.length ? (
              <EmptyState message={t("ai.usage.empty")} />
            ) : (
              <SimpleTable
                columns={[
                  { key: "created_at", label: t("ai.proposals.createdAt") },
                  { key: "task", label: t("ai.usage.task") },
                  { key: "model", label: t("ai.usage.model") },
                  {
                    key: "total_tokens",
                    label: t("ai.usage.tokens"),
                    render: (row) => formatTokens(row.total_tokens),
                  },
                  {
                    key: "duration_ms",
                    label: t("ai.usage.duration"),
                    render: (row) => `${row.duration_ms ?? 0} ms`,
                  },
                  {
                    key: "status",
                    label: t("ai.usage.status"),
                    render: (row) => <StatusBadge value={row.status} />,
                  },
                ]}
                rows={usage.calls}
                emptyMessage={t("ai.usage.empty")}
              />
            )}
          </Card>
        </div>
      )}
    </Page>
  );
}
