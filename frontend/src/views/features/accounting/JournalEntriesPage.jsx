import React, { useState } from "react";
import Page from "../../../components/Page";
import toast from "react-hot-toast";
import { IconPlus, IconRefresh } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useAccountingTranslation } from "../../../i18n/features/accounting";
import { createJournalEntry, useAccounts, useJournalEntries } from "./api";
import { Card, ErrorState, Field, LoadingState, PageHeader, SimpleTable, StatusBadge, formatMoney } from "./ui";

const STATUSES = ["draft", "submitted", "posted", "cancelled"];

const emptyLine = { account_id: "", debit_minor: 0, credit_minor: 0, description: "" };

export default function JournalEntriesPage() {
  const { t } = useAccountingTranslation();
  const [status, setStatus] = useState("");
  const { data: entries, error, isLoading, mutate } = useJournalEntries({ status });
  const { data: accounts } = useAccounts({ is_active: 1 });
  const [showForm, setShowForm] = useState(false);
  const [memo, setMemo] = useState("");
  const [entryDate, setEntryDate] = useState(new Date().toISOString().slice(0, 10));
  const [lines, setLines] = useState([{ ...emptyLine }, { ...emptyLine }]);

  const totals = lines.reduce(
    (acc, line) => ({
      debit: acc.debit + Number(line.debit_minor || 0),
      credit: acc.credit + Number(line.credit_minor || 0),
    }),
    { debit: 0, credit: 0 }
  );
  const difference = totals.debit - totals.credit;

  const updateLine = (index, patch) => {
    setLines((current) => current.map((line, position) => (position === index ? { ...line, ...patch } : line)));
  };

  const handleCreate = async (event) => {
    event.preventDefault();
    try {
      await createJournalEntry({
        entry_date: entryDate,
        memo,
        lines: lines
          .filter((line) => line.account_id)
          .map((line) => ({
            account_id: Number(line.account_id),
            debit_minor: Number(line.debit_minor || 0),
            credit_minor: Number(line.credit_minor || 0),
            description: line.description || null,
          })),
      });
      toast.success(t("accounting.journal.created"));
      setShowForm(false);
      setMemo("");
      setLines([{ ...emptyLine }, { ...emptyLine }]);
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

  return (
    <Page className="px-8 py-6">
      <PageHeader
        title={t("accounting.journal.title")}
        subtitle={t("accounting.journal.subtitle")}
        actions={
          <>
            <select
              className="select select-bordered select-sm"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">{t("accounting.common.all")}</option>
              {STATUSES.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => mutate()}
              className="flex items-center gap-2 rounded-lg border border-restro-border-green bg-restro-bg-gray px-3 py-2 text-sm font-semibold text-restro-text"
            >
              <IconRefresh size={16} stroke={iconStroke} /> {t("accounting.common.refresh")}
            </button>
            <button
              type="button"
              onClick={() => setShowForm((value) => !value)}
              className="flex items-center gap-2 rounded-lg bg-restro-green px-3 py-2 text-sm font-semibold text-white"
            >
              <IconPlus size={16} stroke={iconStroke} /> {t("accounting.journal.new")}
            </button>
          </>
        }
      />

      {showForm && (
        <Card className="mt-6" title={t("accounting.journal.new")}>
          <form onSubmit={handleCreate}>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <Field label={t("accounting.common.date")}>
                <input
                  type="date"
                  className="input input-bordered input-sm w-full"
                  value={entryDate}
                  onChange={(e) => setEntryDate(e.target.value)}
                />
              </Field>
              <Field label={t("accounting.journal.memo")}>
                <input
                  className="input input-bordered input-sm w-full"
                  value={memo}
                  onChange={(e) => setMemo(e.target.value)}
                />
              </Field>
            </div>

            <div className="mt-4 space-y-2">
              {lines.map((line, index) => (
                <div key={index} className="grid grid-cols-1 gap-2 md:grid-cols-4">
                  <select
                    className="select select-bordered select-sm w-full"
                    value={line.account_id}
                    onChange={(e) => updateLine(index, { account_id: e.target.value })}
                  >
                    <option value="">{t("accounting.journal.account")}</option>
                    {accounts
                      .filter((account) => Number(account.is_postable) === 1)
                      .map((account) => (
                        <option key={account.id} value={account.id}>
                          {account.code} — {account.name}
                        </option>
                      ))}
                  </select>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    className="input input-bordered input-sm w-full"
                    placeholder={t("accounting.journal.debit")}
                    value={line.debit_minor || ""}
                    onChange={(e) => updateLine(index, { debit_minor: e.target.value, credit_minor: 0 })}
                  />
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    className="input input-bordered input-sm w-full"
                    placeholder={t("accounting.journal.credit")}
                    value={line.credit_minor || ""}
                    onChange={(e) => updateLine(index, { credit_minor: e.target.value, debit_minor: 0 })}
                  />
                  <input
                    className="input input-bordered input-sm w-full"
                    placeholder={t("accounting.journal.memo")}
                    value={line.description || ""}
                    onChange={(e) => updateLine(index, { description: e.target.value })}
                  />
                </div>
              ))}
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setLines((current) => [...current, { ...emptyLine }])}
                className="rounded-lg border border-restro-border-green px-3 py-2 text-sm font-semibold text-restro-text"
              >
                {t("accounting.journal.addLine")}
              </button>
              <div className="flex items-center gap-4 text-sm">
                <span className="text-restro-text">
                  {t("accounting.journal.debit")}: {formatMoney(totals.debit / 100)}
                </span>
                <span className="text-restro-text">
                  {t("accounting.journal.credit")}: {formatMoney(totals.credit / 100)}
                </span>
                <StatusBadge
                  value={difference === 0 ? t("accounting.journal.balanced") : t("accounting.journal.unbalanced")}
                  tone={difference === 0 ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}
                />
              </div>
              <button
                type="submit"
                className="rounded-lg bg-restro-green px-3 py-2 text-sm font-semibold text-white"
              >
                {t("accounting.common.create")}
              </button>
            </div>
          </form>
        </Card>
      )}

      <Card className="mt-6" title={t("accounting.journal.title")}>
        <SimpleTable
          emptyMessage={t("accounting.journal.empty")}
          columns={[
            { key: "entry_no", label: t("accounting.journal.entryNo") },
            { key: "entry_date", label: t("accounting.common.date"), type: "date" },
            { key: "memo", label: t("accounting.journal.memo") },
            { key: "status", label: t("accounting.common.status"), render: (row) => <StatusBadge value={row.status} /> },
            {
              key: "total_debit",
              label: t("accounting.journal.debit"),
              render: (row) => formatMoney(row.total_debit),
            },
            {
              key: "total_credit",
              label: t("accounting.journal.credit"),
              render: (row) => formatMoney(row.total_credit),
            },
          ]}
          rows={entries}
        />
      </Card>
    </Page>
  );
}
