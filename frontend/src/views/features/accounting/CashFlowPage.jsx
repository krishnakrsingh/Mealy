import React from "react";
import Page from "../../../components/Page";
import { IconRefresh } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useAccountingTranslation } from "../../../i18n/features/accounting";
import { useCashFlow } from "./api";
import { Card, ErrorState, LoadingState, MetricTile, PageHeader, SimpleTable, formatMoney } from "./ui";

export default function CashFlowPage() {
  const { t } = useAccountingTranslation();
  const { data, error, isLoading, mutate } = useCashFlow();

  if (isLoading) return <LoadingState label={t("accounting.common.loading")} />;
  if (error) {
    return (
      <Page className="px-8 py-6">
        <ErrorState message={t("accounting.common.error")} onRetry={() => mutate()} />
      </Page>
    );
  }

  const rows = [
    { item: t("accounting.reports.netProfit"), amount: data?.net_income },
    { item: t("accounting.reports.operating"), amount: data?.operating },
    { item: t("accounting.reports.investing"), amount: data?.investing },
    { item: t("accounting.reports.financing"), amount: data?.financing },
    { item: t("accounting.reports.netChange"), amount: data?.net_change },
  ];

  return (
    <Page className="px-8 py-6">
      <PageHeader
        title={t("accounting.reports.cashFlow")}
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
        <MetricTile label={t("accounting.reports.operating")} value={formatMoney(data?.operating)} />
        <MetricTile label={t("accounting.reports.investing")} value={formatMoney(data?.investing)} />
        <MetricTile label={t("accounting.reports.financing")} value={formatMoney(data?.financing)} />
        <MetricTile label={t("accounting.reports.netChange")} value={formatMoney(data?.net_change)} />
      </div>

      <Card className="mt-6" title={t("accounting.reports.cashFlow")}>
        <SimpleTable
          emptyMessage={t("accounting.reports.empty")}
          columns={[
            { key: "item", label: t("accounting.common.name") },
            { key: "amount", label: t("accounting.common.amount"), render: (row) => formatMoney(row.amount) },
          ]}
          rows={rows}
        />
      </Card>
    </Page>
  );
}
