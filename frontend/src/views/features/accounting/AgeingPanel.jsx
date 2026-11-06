import React from "react";
import Page from "../../../components/Page";
import { IconRefresh } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useAccountingTranslation } from "../../../i18n/features/accounting";
import { Card, ErrorState, LoadingState, MetricTile, PageHeader, SimpleTable, formatMoney } from "./ui";

const BUCKET_KEYS = {
  current: "accounting.reports.current",
  30: "accounting.reports.bucket30",
  60: "accounting.reports.bucket60",
  90: "accounting.reports.bucket90",
  "120+": "accounting.reports.bucket120",
};

/**
 * The shared body of the aged receivable and aged payable screens.
 *
 * @param {{title:string, hook:Function, partyLabel:string}} props
 */
export default function AgeingPanel({ title, hook, partyLabel }) {
  const { t } = useAccountingTranslation();
  const { data, error, isLoading, mutate } = hook();

  if (isLoading) return <LoadingState label={t("accounting.common.loading")} />;
  if (error) {
    return (
      <Page className="px-8 py-6">
        <ErrorState message={t("accounting.common.error")} onRetry={() => mutate()} />
      </Page>
    );
  }

  const buckets = data?.buckets || {};

  return (
    <Page className="px-8 py-6">
      <PageHeader
        title={title}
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

      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3 xl:grid-cols-6">
        <MetricTile label={t("accounting.common.total")} value={formatMoney(data?.total)} />
        {Object.entries(BUCKET_KEYS).map(([bucket, key]) => (
          <MetricTile key={bucket} label={t(key)} value={formatMoney(buckets[bucket] || 0)} />
        ))}
      </div>

      <Card className="mt-6" title={title}>
        <SimpleTable
          emptyMessage={t("accounting.reports.empty")}
          columns={[
            { key: "reference_no", label: t("accounting.payments.reference") },
            { key: "party_name", label: partyLabel },
            { key: "due_date", label: t("accounting.common.date") },
            { key: "overdue_days", label: t("accounting.common.period") },
            { key: "bucket", label: t("accounting.budgets.control") },
            {
              key: "outstanding",
              label: t("accounting.common.amount"),
              render: (row) => formatMoney(row.outstanding),
            },
          ]}
          rows={data?.rows || []}
        />
      </Card>
    </Page>
  );
}
