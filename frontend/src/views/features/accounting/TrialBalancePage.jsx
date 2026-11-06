import React, { useState } from "react";
import Page from "../../../components/Page";
import { IconRefresh } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useAccountingTranslation } from "../../../i18n/features/accounting";
import { useTrialBalance } from "./api";
import { Card, ErrorState, LoadingState, MetricTile, PageHeader, SimpleTable, formatMoney } from "./ui";

export default function TrialBalancePage() {
  const { t } = useAccountingTranslation();
  const [range, setRange] = useState({});
  const { data, error, isLoading, mutate } = useTrialBalance(range);

  if (isLoading) return <LoadingState label={t("accounting.common.loading")} />;
  if (error) {
    return (
      <Page className="px-8 py-6">
        <ErrorState message={t("accounting.common.error")} onRetry={() => mutate()} />
      </Page>
    );
  }

  return (
    <Page className="px-8 py-6">
      <PageHeader
        title={t("accounting.reports.trialBalance")}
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

      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <MetricTile label={t("accounting.reports.totalDebit")} value={formatMoney(data?.total_debit)} />
        <MetricTile label={t("accounting.reports.totalCredit")} value={formatMoney(data?.total_credit)} />
        <MetricTile
          label={t("accounting.reports.difference")}
          value={formatMoney(data?.difference)}
          tone={data?.balanced ? "success" : "error"}
        />
      </div>

      <Card className="mt-6" title={t("accounting.reports.trialBalance")}>
        <SimpleTable
          emptyMessage={t("accounting.reports.empty")}
          columns={[
            { key: "code", label: t("accounting.accounts.code") },
            { key: "name", label: t("accounting.common.name") },
            { key: "root_type", label: t("accounting.accounts.rootType") },
            { key: "debit", label: t("accounting.journal.debit"), render: (row) => formatMoney(row.debit) },
            { key: "credit", label: t("accounting.journal.credit"), render: (row) => formatMoney(row.credit) },
            { key: "balance", label: t("accounting.journal.balance"), render: (row) => formatMoney(row.balance) },
          ]}
          rows={data?.accounts || []}
        />
      </Card>
    </Page>
  );
}
