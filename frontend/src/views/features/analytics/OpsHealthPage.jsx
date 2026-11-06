import React from "react";
import Page from "../../../components/Page";
import toast from "react-hot-toast";
import { IconActivity, IconRefresh, IconServer } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useAnalyticsTranslation } from "../../../i18n/features/analytics";
import {
  runOpsJob,
  useOpsHealth,
  useOpsJobs,
  useOpsMetrics,
  useOpsUsage,
} from "./api";
import { Card, ErrorState, KeyValueTable, LoadingState, SimpleTable, StatusBadge } from "./ui";

export default function OpsHealthPage() {
  const { t } = useAnalyticsTranslation();
  const { data: health, error, isLoading, mutate } = useOpsHealth();
  const { registered, recentRuns, mutate: mutateJobs } = useOpsJobs();
  const { data: usage } = useOpsUsage();
  const { data: metrics } = useOpsMetrics();

  const handleRun = async (name) => {
    try {
      await runOpsJob(name);
      toast.success(t("analytics.ops.runQueued"));
      await Promise.all([mutateJobs(), mutate()]);
    } catch (requestError) {
      console.error(requestError);
      toast.error(requestError?.response?.data?.message || t("analytics.common.error"));
    }
  };

  const refreshAll = () => {
    mutate();
    mutateJobs();
  };

  if (isLoading) return <LoadingState label={t("analytics.common.loading")} />;

  if (error) {
    return (
      <Page className="px-8 py-6">
        <ErrorState message={t("analytics.ops.error")} onRetry={refreshAll} />
      </Page>
    );
  }

  const checks = health?.checks || {};

  return (
    <Page className="px-8 py-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-restro-text">{t("analytics.ops.title")}</h3>
          <p className="mt-1 text-sm text-restro-gray">{t("analytics.ops.subtitle")}</p>
        </div>
        <div className="flex items-center gap-3">
          <StatusBadge
            value={
              health?.status === "ok"
                ? t("analytics.ops.statusOk")
                : t("analytics.ops.statusDegraded")
            }
            tone={health?.status === "ok" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}
          />
          <button
            type="button"
            onClick={refreshAll}
            className="flex items-center gap-2 rounded-lg border border-restro-border-green bg-restro-bg-gray px-3 py-2 text-sm font-semibold text-restro-text"
          >
            <IconRefresh size={16} stroke={iconStroke} /> {t("analytics.common.refresh")}
          </button>
        </div>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card title={t("analytics.ops.database")}>
          <KeyValueTable
            rows={[
              {
                label: t("analytics.ops.status"),
                value: checks.database?.reachable
                  ? t("analytics.ops.reachable")
                  : t("analytics.ops.unreachable"),
              },
              { label: t("analytics.ops.latency"), value: `${checks.database?.latencyMs ?? 0} ms` },
              {
                label: t("analytics.ops.encryption"),
                value: checks.encryption?.configured
                  ? t("analytics.ops.configured")
                  : t("analytics.ops.notConfigured"),
              },
              {
                label: t("analytics.ops.credentialCrypto"),
                value: checks.credentialCrypto?.configured
                  ? t("analytics.ops.configured")
                  : t("analytics.ops.notConfigured"),
              },
            ]}
          />
        </Card>

        <Card title={t("analytics.ops.queues")}>
          <KeyValueTable
            rows={Object.entries(checks.queues || {})
              .filter(([key]) => key !== "error")
              .map(([key, value]) => ({ label: key, value: value ?? 0 }))}
          />
          {!Object.keys(checks.queues || {}).length && (
            <p className="text-sm text-restro-text">{t("analytics.ops.noData")}</p>
          )}
        </Card>

        <Card title={t("analytics.ops.scheduler")}>
          <KeyValueTable
            rows={[
              { label: t("analytics.ops.jobs"), value: checks.scheduler?.jobCount ?? 0 },
              { label: "enabled", value: checks.scheduler?.enabledJobCount ?? 0 },
              { label: "running", value: checks.scheduler?.runningJobCount ?? 0 },
            ]}
          />
        </Card>

        <Card title={t("analytics.ops.migrations")}>
          <KeyValueTable
            rows={[
              { label: "applied", value: checks.migrations?.appliedCount ?? 0 },
              { label: "pending", value: checks.migrations?.pendingCount ?? 0 },
            ]}
          />
          {checks.migrations?.pending?.length ? (
            <ul className="mt-3 space-y-1 text-xs text-amber-700">
              {checks.migrations.pending.map((file) => (
                <li key={file}>{file}</li>
              ))}
            </ul>
          ) : null}
        </Card>

        <Card title={t("analytics.ops.events")}>
          <KeyValueTable
            rows={[{ label: "events", value: checks.events?.eventCount ?? 0 }]}
          />
          <div className="mt-3 max-h-48 overflow-y-auto text-xs text-restro-text">
            {Object.entries(checks.events?.registrations || {}).map(([event, handlers]) => (
              <p key={event}>
                <span className="font-semibold">{event}</span> — {(handlers || []).join(", ")}
              </p>
            ))}
          </div>
        </Card>

        <Card title={t("analytics.ops.metrics")}>
          <KeyValueTable
            rows={[
              { label: t("analytics.ops.totalRequests"), value: metrics?.requests?.totalRequests ?? 0 },
              { label: t("analytics.ops.errorRate"), value: `${metrics?.requests?.errorRate ?? 0}%` },
              { label: t("analytics.ops.slowRequests"), value: metrics?.requests?.slowRequestCount ?? 0 },
              { label: t("analytics.ops.averageDuration"), value: `${metrics?.requests?.averageDurationMs ?? 0} ms` },
              { label: t("analytics.ops.p95"), value: `${metrics?.requests?.p95DurationMs ?? 0} ms` },
            ]}
          />
        </Card>
      </div>

      <Card className="mt-6" title="Per-route latency (p50 / p95)">
        <SimpleTable
          emptyMessage={t("analytics.ops.noData")}
          columns={[
            { key: "route", label: "Route" },
            { key: "count", label: "Count" },
            { key: "errors", label: "Errors" },
            { key: "p50DurationMs", label: "p50 (ms)", render: (row) => `${row.p50DurationMs ?? 0}` },
            { key: "p95DurationMs", label: "p95 (ms)", render: (row) => `${row.p95DurationMs ?? 0}` },
          ]}
          rows={metrics?.requests?.byRoute || []}
        />
      </Card>

      <Card className="mt-6" title={t("analytics.ops.jobs")}>
        <SimpleTable
          emptyMessage={t("analytics.ops.noData")}
          columns={[
            { key: "name", label: t("analytics.ops.jobName") },
            { key: "everyMs", label: t("analytics.ops.everyMs") },
            {
              key: "enabled",
              label: t("analytics.common.status"),
              render: (row) => (
                <StatusBadge
                  value={row.enabled ? t("analytics.common.active") : t("analytics.common.inactive")}
                  tone={row.enabled ? "bg-emerald-50 text-emerald-700" : "bg-restro-bg-gray text-restro-text"}
                />
              ),
            },
            {
              key: "lastRunAt",
              label: t("analytics.ops.lastRun"),
              render: (row) =>
                row.lastRun ? `${row.lastRun.status} — ${row.lastRun.created_at}` : "—",
            },
            {
              key: "actions",
              label: t("analytics.common.actions"),
              render: (row) => (
                <button
                  type="button"
                  onClick={() => handleRun(row.name)}
                  className="flex items-center gap-1 rounded-md border border-restro-border-green px-2 py-1 text-xs text-restro-text"
                >
                  <IconActivity size={12} stroke={iconStroke} /> {t("analytics.ops.runNow")}
                </button>
              ),
            },
          ]}
          rows={registered}
        />
      </Card>

      <Card className="mt-6" title={t("analytics.ops.recentRuns")}>
        <SimpleTable
          emptyMessage={t("analytics.ops.noData")}
          columns={[
            { key: "created_at", label: t("analytics.ops.lastRun") },
            { key: "job_name", label: t("analytics.ops.jobName") },
            {
              key: "status",
              label: t("analytics.common.status"),
              render: (row) => <StatusBadge value={row.status} />,
            },
            { key: "duration_ms", label: t("analytics.ops.averageDuration") },
          ]}
          rows={recentRuns}
        />
      </Card>

      {usage?.tenants?.length ? (
        <Card className="mt-6" title={t("analytics.ops.usage")}>
          <SimpleTable
            columns={[
              { key: "name", label: t("analytics.ops.tenant") },
              { key: "orders", label: t("analytics.ops.orders") },
              { key: "customers", label: t("analytics.ops.customers") },
              { key: "notifications", label: t("analytics.ops.notifications") },
              { key: "digestRuns", label: t("analytics.ops.jobs") },
            ]}
            rows={usage.tenants}
          />
          {usage.storage?.totalBytes !== null && usage.storage?.totalBytes !== undefined ? (
            <p className="mt-3 flex items-center gap-2 text-xs text-restro-gray">
              <IconServer size={14} stroke={iconStroke} />
              {t("analytics.ops.storage")}: {Math.round(usage.storage.totalBytes / 1024 / 1024)} MB
            </p>
          ) : null}
        </Card>
      ) : null}
    </Page>
  );
}
