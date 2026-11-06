import React from "react";
import Page from "../../../components/Page";
import { IconRefresh, IconShieldCheck } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useAccountingTranslation } from "../../../i18n/features/accounting";
import { useAccountingAudit, useAuditFindings } from "./api";
import { Card, ErrorState, LoadingState, MetricTile, PageHeader, SimpleTable, StatusBadge } from "./ui";

export default function AccountingAuditPage() {
  const { t } = useAccountingTranslation();
  const { data: audit, error, isLoading, mutate } = useAccountingAudit();
  const { data: findings, mutate: mutateFindings } = useAuditFindings();

  const refresh = () => {
    mutate();
    mutateFindings();
  };

  if (isLoading) return <LoadingState label={t("accounting.common.loading")} />;
  if (error) {
    return (
      <Page className="px-8 py-6">
        <ErrorState message={t("accounting.common.error")} onRetry={refresh} />
      </Page>
    );
  }

  const summary = audit?.summary || {};

  return (
    <Page className="px-8 py-6">
      <PageHeader
        title={t("accounting.audit.title")}
        subtitle={t("accounting.audit.subtitle")}
        actions={
          <button
            type="button"
            onClick={refresh}
            className="flex items-center gap-2 rounded-lg border border-restro-border-green bg-restro-bg-gray px-3 py-2 text-sm font-semibold text-restro-text"
          >
            <IconRefresh size={16} stroke={iconStroke} /> {t("accounting.audit.run")}
          </button>
        }
      />

      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <MetricTile label={t("accounting.audit.findings")} value={summary.total || 0} />
        <MetricTile
          label={t("accounting.audit.error")}
          value={summary.by_severity?.error || 0}
          tone={summary.by_severity?.error ? "error" : "success"}
        />
        <MetricTile label={t("accounting.audit.warning")} value={summary.by_severity?.warning || 0} />
      </div>

      <Card className="mt-6" title={t("accounting.audit.findings")}>
        <div className="mb-3 flex items-center gap-2 text-sm">
          <IconShieldCheck size={16} stroke={iconStroke} className="text-restro-green" />
          <span className="text-restro-text">
            {summary.passed ? t("accounting.audit.passed") : t("accounting.audit.failed")}
          </span>
          <StatusBadge
            value={summary.passed ? t("accounting.audit.passed") : t("accounting.audit.failed")}
            tone={summary.passed ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}
          />
        </div>
        <SimpleTable
          emptyMessage={t("accounting.audit.passed")}
          columns={[
            { key: "check_type", label: t("accounting.audit.checkType") },
            { key: "severity", label: t("accounting.audit.severity"), render: (row) => <StatusBadge value={row.severity} /> },
            { key: "entity_type", label: t("accounting.common.type") },
            { key: "entity_id", label: t("accounting.common.code") },
            { key: "message", label: t("accounting.common.description") },
          ]}
          rows={audit?.findings || findings || []}
        />
      </Card>
    </Page>
  );
}
