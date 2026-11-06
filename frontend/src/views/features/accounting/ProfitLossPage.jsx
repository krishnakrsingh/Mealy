import React from "react";
import Page from "../../../components/Page";
import { IconRefresh } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useAccountingTranslation } from "../../../i18n/features/accounting";
import { useProfitLoss } from "./api";
import { Card, ErrorState, LoadingState, MetricTile, PageHeader, SimpleTable, StatusBadge, formatMoney } from "./ui";

export default function ProfitLossPage() {
  const { t } = useAccountingTranslation();
  const { data, error, isLoading, mutate } = useProfitLoss();

  if (isLoading) return <LoadingState label={t("accounting.common.loading")} />;
  if (error) {
    return (
      <Page className="px-8 py-6">
        <ErrorState message={t("accounting.common.error")} onRetry={() => mutate()} />
      </Page>
    );
  }

  const totals = data?.totals || {};
  const reconciliation = data?.reconciliation;

  return (
    <Page className="px-8 py-6">
      <PageHeader
        title={t("accounting.reports.profitLoss")}
        subtitle={t("accounting.reports.title")}
        actions={
          <button
            type="button"
            onClick={() => mutate()}
            className="flex items-center gap-2 rounded-lg border border-restro-border-green bg-restro-bg-gray px-3 py-2 text-sm font-semibold text-restro-text"
          >
            <IconRefresh size={16} stroke={iconStroke} /> {t("accounting.common.refresh")}
          </button>
        }
      />

      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricTile label={t("accounting.reports.income")} value={formatMoney(totals.income)} />
        <MetricTile label={t("accounting.reports.expenses")} value={formatMoney(totals.expense)} />
        <MetricTile
          label={t("accounting.reports.netProfit")}
          value={formatMoney(totals.net_profit)}
          tone={Number(totals.net_profit) < 0 ? "error" : "success"}
        />
        <MetricTile label={t("accounting.common.period")} value={formatMoney(totals.previous_net_profit)} />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card title={t("accounting.reports.income")}>
          <SimpleTable
            emptyMessage={t("accounting.reports.empty")}
            columns={[
              { key: "code", label: t("accounting.accounts.code") },
              { key: "name", label: t("accounting.common.name") },
              { key: "amount", label: t("accounting.common.amount"), render: (row) => formatMoney(row.amount) },
            ]}
            rows={data?.income || []}
          />
        </Card>

        <Card title={t("accounting.reports.expenses")}>
          <SimpleTable
            emptyMessage={t("accounting.reports.empty")}
            columns={[
              { key: "code", label: t("accounting.accounts.code") },
              { key: "name", label: t("accounting.common.name") },
              { key: "amount", label: t("accounting.common.amount"), render: (row) => formatMoney(row.amount) },
            ]}
            rows={data?.expense || []}
          />
        </Card>
      </div>

      {reconciliation && (
        <Card className="mt-6" title={t("accounting.reports.profitLoss")}>
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <span className="text-restro-text">
              {t("accounting.reports.income")}: {formatMoney(reconciliation.ledger_revenue)}
            </span>
            <StatusBadge
              value={reconciliation.reconciled ? t("accounting.audit.passed") : t("accounting.audit.failed")}
              tone={reconciliation.reconciled ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}
            />
          </div>
          <SimpleTable
            emptyMessage={t("accounting.reports.empty")}
            columns={[
              { key: "account_code", label: t("accounting.accounts.code") },
              { key: "account_name", label: t("accounting.common.name") },
              { key: "revenue", label: t("accounting.common.amount"), render: (row) => formatMoney(row.revenue) },
            ]}
            rows={reconciliation.accounts || []}
          />
        </Card>
      )}
    </Page>
  );
}
