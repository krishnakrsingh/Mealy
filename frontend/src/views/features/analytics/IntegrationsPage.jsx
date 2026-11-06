import React, { useState } from "react";
import Page from "../../../components/Page";
import toast from "react-hot-toast";
import { IconPlug, IconRefresh, IconRun } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useAnalyticsTranslation } from "../../../i18n/features/analytics";
import {
  disableIntegration,
  enableIntegration,
  runIntegration,
  updateIntegrationConfig,
  useIntegrationRuns,
  useIntegrations,
} from "./api";
import { Card, EmptyState, ErrorState, Field, LoadingState, SimpleTable, StatusBadge } from "./ui";

export default function IntegrationsPage() {
  const { t } = useAnalyticsTranslation();
  const { data: integrations, error, isLoading, mutate } = useIntegrations();
  const [selected, setSelected] = useState(null);
  const [config, setConfig] = useState({});
  const [secrets, setSecrets] = useState({});
  const [runsProvider, setRunsProvider] = useState(null);

  const { data: runs } = useIntegrationRuns(runsProvider);

  const openProvider = (integration) => {
    setSelected(integration);
    setConfig(integration.config || {});
    setSecrets({});
  };

  const handleEnable = async (integration) => {
    try {
      await enableIntegration(integration.id, { config, secrets });
      toast.success(t("analytics.integrations.enabledToast"));
      await mutate();
    } catch (requestError) {
      console.error(requestError);
      toast.error(requestError?.response?.data?.message || t("analytics.common.error"));
    }
  };

  const handleDisable = async (integration) => {
    try {
      await disableIntegration(integration.id);
      toast.success(t("analytics.integrations.disabledToast"));
      await mutate();
    } catch (requestError) {
      console.error(requestError);
      toast.error(t("analytics.common.error"));
    }
  };

  const handleSaveConfig = async (integration) => {
    try {
      await updateIntegrationConfig(integration.id, config);
      toast.success(t("analytics.integrations.saved"));
      await mutate();
    } catch (requestError) {
      console.error(requestError);
      toast.error(t("analytics.common.error"));
    }
  };

  const handleRun = async (integration) => {
    try {
      const response = await runIntegration(integration.id, { action: "run" });
      const result = response?.data?.data;
      if (result?.status === "success") {
        toast.success(t("analytics.integrations.ran"));
      } else {
        toast.error(result?.message || t("analytics.integrations.notImplemented"));
      }
      await mutate();
    } catch (requestError) {
      console.error(requestError);
      toast.error(requestError?.response?.data?.message || t("analytics.common.error"));
    }
  };

  if (isLoading) return <LoadingState label={t("analytics.common.loading")} />;

  if (error) {
    return (
      <Page className="px-8 py-6">
        <ErrorState message={t("analytics.integrations.error")} onRetry={mutate} />
      </Page>
    );
  }

  return (
    <Page className="px-8 py-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-restro-text">{t("analytics.integrations.title")}</h3>
          <p className="mt-1 text-sm text-restro-gray">{t("analytics.integrations.subtitle")}</p>
        </div>
        <button
          type="button"
          onClick={mutate}
          className="flex items-center gap-2 rounded-lg border border-restro-border-green bg-restro-bg-gray px-3 py-2 text-sm font-semibold text-restro-text"
        >
          <IconRefresh size={16} stroke={iconStroke} /> {t("analytics.common.refresh")}
        </button>
      </div>

      {!integrations.length ? (
        <EmptyState message={t("analytics.integrations.empty")} />
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
          {integrations.map((integration) => (
            <Card
              key={integration.id}
              title={integration.name}
              subtitle={integration.description}
              actions={
                <>
                  <StatusBadge
                    value={
                      integration.enabled ? t("analytics.common.active") : t("analytics.common.inactive")
                    }
                    tone={integration.enabled ? "bg-emerald-50 text-emerald-700" : "bg-restro-bg-gray text-restro-text"}
                  />
                  <StatusBadge
                    value={
                      integration.configured
                        ? t("analytics.integrations.configured")
                        : t("analytics.integrations.notConfigured")
                    }
                    tone={
                      integration.configured
                        ? "bg-sky-50 text-sky-700"
                        : "bg-restro-bg-gray text-restro-text"
                    }
                  />
                </>
              }
            >
              {!integration.implemented && (
                <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  {integration.note || t("analytics.integrations.notImplemented")}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2">
                {integration.enabled ? (
                  <button
                    type="button"
                    onClick={() => handleDisable(integration)}
                    className="rounded-lg border border-restro-border-green bg-restro-bg-gray px-3 py-2 text-sm font-semibold text-restro-text"
                  >
                    {t("analytics.integrations.disable")}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!integration.implemented}
                    onClick={() => handleEnable(integration)}
                    className="rounded-lg border border-restro-border-green bg-restro-green px-3 py-2 text-sm font-semibold text-white disabled:opacity-40"
                  >
                    {t("analytics.integrations.enable")}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openProvider(integration)}
                  className="flex items-center gap-2 rounded-lg border border-restro-border-green bg-restro-bg-gray px-3 py-2 text-sm font-semibold text-restro-text"
                >
                  <IconPlug size={14} stroke={iconStroke} /> {t("analytics.integrations.config")}
                </button>
                <button
                  type="button"
                  disabled={!integration.enabled || !integration.implemented}
                  onClick={() => handleRun(integration)}
                  className="flex items-center gap-2 rounded-lg border border-restro-border-green bg-restro-bg-gray px-3 py-2 text-sm font-semibold text-restro-text disabled:opacity-40"
                >
                  <IconRun size={14} stroke={iconStroke} /> {t("analytics.integrations.run")}
                </button>
                <button
                  type="button"
                  onClick={() => setRunsProvider(integration.id)}
                  className="rounded-lg border border-restro-border-green bg-restro-bg-gray px-3 py-2 text-sm font-semibold text-restro-text"
                >
                  {t("analytics.integrations.runs")}
                </button>
              </div>

              <p className="mt-3 text-xs text-restro-gray">
                {t("analytics.integrations.lastRun")}: {integration.lastRunAt || "—"}
                {integration.lastError ? (
                  <span className="block text-red-600">
                    {t("analytics.integrations.lastError")}: {integration.lastError}
                  </span>
                ) : null}
              </p>
            </Card>
          ))}
        </div>
      )}

      {selected && (
        <Card
          className="mt-6"
          title={`${t("analytics.integrations.config")} — ${selected.name}`}
          actions={
            <button
              type="button"
              onClick={() => {
                setSelected(null);
                setRunsProvider(null);
              }}
              className="rounded-lg border border-restro-border-green bg-restro-bg-gray px-3 py-2 text-sm font-semibold text-restro-text"
            >
              {t("analytics.common.close")}
            </button>
          }
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {Object.entries(selected.configSchema || {}).map(([key, definition]) => (
              <Field key={key} label={`${definition.label || key}${definition.required ? " *" : ""}`}>
                {definition.type === "boolean" ? (
                  <label className="flex items-center gap-2 text-sm text-restro-text">
                    <input
                      type="checkbox"
                      className="checkbox checkbox-sm"
                      checked={Boolean(config[key])}
                      onChange={(event) => setConfig({ ...config, [key]: event.target.checked })}
                    />
                    {config[key] ? t("analytics.common.yes") : t("analytics.common.no")}
                  </label>
                ) : definition.type === "enum" ? (
                  <select
                    className="select select-bordered select-sm w-full bg-transparent"
                    value={config[key] ?? definition.default ?? ""}
                    onChange={(event) => setConfig({ ...config, [key]: event.target.value })}
                  >
                    {(definition.options || []).map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type={definition.type === "number" ? "number" : "text"}
                    className="input input-bordered input-sm w-full bg-transparent"
                    value={config[key] ?? ""}
                    onChange={(event) =>
                      setConfig({
                        ...config,
                        [key]:
                          definition.type === "number"
                            ? Number(event.target.value)
                            : event.target.value,
                      })
                    }
                  />
                )}
              </Field>
            ))}
          </div>

          {Object.keys(selected.secretSchema || {}).length > 0 && (
            <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
              {Object.entries(selected.secretSchema).map(([key, definition]) => (
                <Field key={key} label={`${definition.label || key}`}>
                  <input
                    type="password"
                    className="input input-bordered input-sm w-full bg-transparent"
                    value={secrets[key] || ""}
                    onChange={(event) => setSecrets({ ...secrets, [key]: event.target.value })}
                  />
                </Field>
              ))}
            </div>
          )}

          <div className="mt-5 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => handleSaveConfig(selected)}
              className="rounded-lg border border-restro-border-green bg-restro-bg-gray px-4 py-2 text-sm font-semibold text-restro-text"
            >
              {t("analytics.integrations.saveConfig")}
            </button>
            <button
              type="button"
              onClick={() => handleEnable(selected)}
              className="rounded-lg border border-restro-border-green bg-restro-green px-4 py-2 text-sm font-semibold text-white"
            >
              {t("analytics.integrations.enable")}
            </button>
          </div>
        </Card>
      )}

      {runsProvider && (
        <Card
          className="mt-6"
          title={t("analytics.integrations.runs")}
          actions={
            <button
              type="button"
              onClick={() => setRunsProvider(null)}
              className="rounded-lg border border-restro-border-green bg-restro-bg-gray px-3 py-2 text-sm font-semibold text-restro-text"
            >
              {t("analytics.common.close")}
            </button>
          }
        >
          {!runs.length ? (
            <p className="py-6 text-center text-sm text-restro-text">
              {t("analytics.integrations.noRuns")}
            </p>
          ) : (
            <SimpleTable
              columns={[
                { key: "created_at", label: t("analytics.integrations.lastRun") },
                { key: "action", label: t("analytics.common.name") },
                {
                  key: "status",
                  label: t("analytics.common.status"),
                  render: (row) => <StatusBadge value={row.status} />,
                },
                { key: "error_message", label: t("analytics.integrations.lastError") },
              ]}
              rows={runs}
            />
          )}
        </Card>
      )}
    </Page>
  );
}
