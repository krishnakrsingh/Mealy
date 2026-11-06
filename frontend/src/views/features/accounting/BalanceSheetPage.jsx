import React from "react";
import Page from "../../../components/Page";
import { IconRefresh } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useAccountingTranslation } from "../../../i18n/features/accounting";
import { useBalanceSheet } from "./api";
import { Card, ErrorState, LoadingState, MetricTile, PageHeader, SimpleTable, formatMoney } from "./ui";

export default function BalanceSheetPage() {
  const { t } = useAccountingTranslation();
  const { data, error, isLoading, mutate } = useBalanceSheet();

  if (isLoading) return <LoadingState label={t("accounting.common.loading")} />;
  if (error) {
    return (
      <Page className="px-8 py-6">
        <ErrorState message={t("accounting.common.error")} onRetry={() => mutate()} />
      </Page>
    );
  }

  const totals = data?.totals || {};

  return (
    <Page className="px-8 py-6">
      <PageHeader
        title={t("accounting.reports.balanceSheet")}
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
        <MetricTile label={t("accounting.reports.assets")} value={formatMoney(totals.assets)} />
        <MetricTile label={t("accounting.reports.liabilities")} value={formatMoney(totals.liabilities)} />
        <MetricTile label={t("accounting.reports.equity")} value={formatMoney(totals.total_equity)} />
        <MetricTile
          label={t("accounting.reports.difference")}
          value={formatMoney(totals.difference)}
          tone={totals.balanced ? "success" : "error"}
        />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card title={t("accounting.reports.assets")}>
          <SimpleTable
            emptyMessage={t("accounting.reports.empty")}
            columns={[
              { key: "code", label: t("accounting.accounts.code") },
              { key: "name", label: t("accounting.common.name") },
              { key: "amount", label: t("accounting.common.amount"), render: (row) => formatMoney(row.amount) },
            ]}
            rows={data?.assets || []}
          />
        </Card>

        <Card title={t("accounting.reports.liabilities")}>
          <SimpleTable
            emptyMessage={t("accounting.reports.empty")}
            columns={[
              { key: "code", label: t("accounting.accounts.code") },
              { key: "name", label: t("accounting.common.name") },
              { key: "amount", label: t("accounting.common.amount"), render: (row) => formatMoney(row.amount) },
            ]}
            rows={data?.liabilities || []}
          />
        </Card>

        <Card title={t("accounting.reports.equity")}>
          <SimpleTable
            emptyMessage={t("accounting.reports.empty")}
            columns={[
              { key: "code", label: t("accounting.accounts.code") },
              { key: "name", label: t("accounting.common.name") },
              { key: "amount", label: t("accounting.common.amount"), render: (row) => formatMoney(row.amount) },
            ]}
            rows={data?.equity || []}
          />
        </Card>
      </div>
    </Page>
  );
}
