import React from "react";
import Page from "../../../components/Page";
import toast from "react-hot-toast";
import { IconArrowBackUp, IconCheck, IconRefresh, IconSend } from "@tabler/icons-react";
import { useParams } from "react-router-dom";
import { iconStroke } from "../../../config/config";
import { useAccountingTranslation } from "../../../i18n/features/accounting";
import {
  cancelJournalEntry,
  postJournalEntry,
  reverseJournalEntry,
  submitJournalEntry,
  useJournalEntry,
} from "./api";
import { Card, ErrorState, KeyValueTable, LoadingState, PageHeader, SimpleTable, StatusBadge, formatMoney } from "./ui";

export default function JournalEntryPage({ id: idProp = null }) {
  const { id: routeId } = useParams();
  const id = idProp || routeId;
  const { t } = useAccountingTranslation();
  const { data: entry, error, isLoading, mutate } = useJournalEntry(id);

  const run = async (action, successKey, payload) => {
    try {
      await action(id, payload);
      toast.success(t(successKey));
      await mutate();
    } catch (requestError) {
      toast.error(requestError?.response?.data?.message || t("accounting.common.error"));
    }
  };

  if (isLoading) return <LoadingState label={t("accounting.common.loading")} />;
  if (error) {
    return (
      <Page className="px-8 py-6">
        <ErrorState message={t("accounting.common.error")} onRetry={() => mutate()} />
      </Page>
    );
  }
  if (!entry) {
    return (
      <Page className="px-8 py-6">
        <PageHeader title={t("accounting.journal.title")} />
        <Card className="mt-6">
          <p className="py-8 text-center text-sm text-restro-text">{t("accounting.journal.empty")}</p>
        </Card>
      </Page>
    );
  }

  return (
    <Page className="px-8 py-6">
      <PageHeader
        title={`${t("accounting.journal.title")} — ${entry.entry_no}`}
        subtitle={entry.memo || ""}
        actions={
          <>
            <button
              type="button"
              onClick={() => mutate()}
              className="flex items-center gap-2 rounded-lg border border-restro-border-green bg-restro-bg-gray px-3 py-2 text-sm font-semibold text-restro-text"
            >
              <IconRefresh size={16} stroke={iconStroke} /> {t("accounting.common.refresh")}
            </button>
            {entry.status === "draft" && (
              <button
                type="button"
                onClick={() => run(submitJournalEntry, "accounting.journal.submitted")}
                className="flex items-center gap-2 rounded-lg border border-restro-border-green px-3 py-2 text-sm font-semibold text-restro-text"
              >
                <IconSend size={16} stroke={iconStroke} /> {t("accounting.journal.submit")}
              </button>
            )}
            {entry.status === "submitted" && (
              <button
                type="button"
                onClick={() => run(postJournalEntry, "accounting.journal.posted")}
                className="flex items-center gap-2 rounded-lg bg-restro-green px-3 py-2 text-sm font-semibold text-white"
              >
                <IconCheck size={16} stroke={iconStroke} /> {t("accounting.journal.post")}
              </button>
            )}
            {entry.status === "posted" && (
              <button
                type="button"
                onClick={() => run(reverseJournalEntry, "accounting.journal.reversed")}
                className="flex items-center gap-2 rounded-lg border border-restro-border-green px-3 py-2 text-sm font-semibold text-restro-text"
              >
                <IconArrowBackUp size={16} stroke={iconStroke} /> {t("accounting.journal.reverse")}
              </button>
            )}
            {entry.status !== "posted" && entry.status !== "cancelled" && (
              <button
                type="button"
                onClick={() => run(cancelJournalEntry, "accounting.journal.cancelled")}
                className="rounded-lg border border-red-200 px-3 py-2 text-sm font-semibold text-red-600"
              >
                {t("accounting.journal.cancelEntry")}
              </button>
            )}
          </>
        }
      />

      <Card className="mt-6" title={t("accounting.journal.title")}>
        <KeyValueTable
          rows={[
            { label: t("accounting.journal.entryNo"), value: entry.entry_no },
            { label: t("accounting.common.date"), value: entry.entry_date },
            { label: t("accounting.common.status"), value: <StatusBadge value={entry.status} /> },
            { label: t("accounting.journal.debit"), value: formatMoney(entry.total_debit) },
            { label: t("accounting.journal.credit"), value: formatMoney(entry.total_credit) },
            { label: t("accounting.journal.reference"), value: entry.reference || "—" },
          ]}
        />
      </Card>

      <Card className="mt-6" title={t("accounting.journal.lines")}>
        <SimpleTable
          columns={[
            { key: "line_no", label: "#" },
            { key: "account_code", label: t("accounting.accounts.code") },
            { key: "account_name", label: t("accounting.journal.account") },
            { key: "description", label: t("accounting.common.description") },
            { key: "debit", label: t("accounting.journal.debit"), render: (row) => formatMoney(row.debit) },
            { key: "credit", label: t("accounting.journal.credit"), render: (row) => formatMoney(row.credit) },
          ]}
          rows={entry.lines || []}
        />
      </Card>
    </Page>
  );
}
