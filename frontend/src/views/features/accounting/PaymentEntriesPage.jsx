import React, { useState } from "react";
import Page from "../../../components/Page";
import toast from "react-hot-toast";
import { IconPlus, IconRefresh } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useAccountingTranslation } from "../../../i18n/features/accounting";
import {
  createPaymentEntry,
  useAccounts,
  usePaymentEntries,
  useUnallocatedPayments,
} from "./api";
import { Card, ErrorState, Field, LoadingState, PageHeader, SimpleTable, StatusBadge, formatMoney } from "./ui";

const ENTRY_TYPES = ["receive", "pay", "transfer"];

export default function PaymentEntriesPage() {
  const { t } = useAccountingTranslation();
  const [entryType, setEntryType] = useState("");
  const { data: entries, error, isLoading, mutate } = usePaymentEntries({ entry_type: entryType });
  const { data: unallocated } = useUnallocatedPayments();
  const { data: accounts } = useAccounts({ is_active: 1 });
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    entry_type: "receive",
    amount: "",
    account_id: "",
    counter_account_id: "",
    party_name: "",
    memo: "",
  });

  const postables = (accounts || []).filter((account) => Number(account.is_postable) === 1);

  const handleCreate = async (event) => {
    event.preventDefault();
    try {
      await createPaymentEntry({
        entry_type: form.entry_type,
        amount: Number(form.amount),
        account_id: Number(form.account_id),
        counter_account_id: form.counter_account_id ? Number(form.counter_account_id) : undefined,
        party_name: form.party_name || undefined,
        memo: form.memo || undefined,
      });
      toast.success(t("accounting.payments.created"));
      setShowForm(false);
      setForm({ entry_type: "receive", amount: "", account_id: "", counter_account_id: "", party_name: "", memo: "" });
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
        title={t("accounting.payments.title")}
        subtitle={t("accounting.payments.subtitle")}
        actions={
          <>
            <select
              className="select select-bordered select-sm"
              value={entryType}
              onChange={(e) => setEntryType(e.target.value)}
            >
              <option value="">{t("accounting.common.all")}</option>
              {ENTRY_TYPES.map((value) => (
                <option key={value} value={value}>
                  {t(`accounting.payments.${value}`)}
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
              <IconPlus size={16} stroke={iconStroke} /> {t("accounting.payments.new")}
            </button>
          </>
        }
      />

      {showForm && (
        <Card className="mt-6" title={t("accounting.payments.new")}>
          <form onSubmit={handleCreate} className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <Field label={t("accounting.payments.entryType")}>
              <select
                className="select select-bordered select-sm w-full"
                value={form.entry_type}
                onChange={(e) => setForm({ ...form, entry_type: e.target.value })}
              >
                {ENTRY_TYPES.map((value) => (
                  <option key={value} value={value}>
                    {t(`accounting.payments.${value}`)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("accounting.common.amount")}>
              <input
                type="number"
                min="0"
                step="0.01"
                className="input input-bordered input-sm w-full"
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
                required
              />
            </Field>
            <Field label={t("accounting.payments.account")}>
              <select
                className="select select-bordered select-sm w-full"
                value={form.account_id}
                onChange={(e) => setForm({ ...form, account_id: e.target.value })}
                required
              >
                <option value="">—</option>
                {postables.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.code} — {account.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("accounting.payments.counterAccount")}>
              <select
                className="select select-bordered select-sm w-full"
                value={form.counter_account_id}
                onChange={(e) => setForm({ ...form, counter_account_id: e.target.value })}
              >
                <option value="">—</option>
                {postables.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.code} — {account.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("accounting.payments.party")}>
              <input
                className="input input-bordered input-sm w-full"
                value={form.party_name}
                onChange={(e) => setForm({ ...form, party_name: e.target.value })}
              />
            </Field>
            <Field label={t("accounting.journal.memo")}>
              <input
                className="input input-bordered input-sm w-full"
                value={form.memo}
                onChange={(e) => setForm({ ...form, memo: e.target.value })}
              />
            </Field>
            <div className="md:col-span-3">
              <button type="submit" className="rounded-lg bg-restro-green px-3 py-2 text-sm font-semibold text-white">
                {t("accounting.common.create")}
              </button>
            </div>
          </form>
        </Card>
      )}

      <Card className="mt-6" title={t("accounting.payments.title")}>
        <SimpleTable
          emptyMessage={t("accounting.payments.empty")}
          columns={[
            { key: "entry_no", label: t("accounting.payments.entryNo") },
            { key: "entry_date", label: t("accounting.common.date") },
            { key: "entry_type", label: t("accounting.payments.entryType") },
            { key: "party_name", label: t("accounting.payments.party") },
            {
              key: "amount",
              label: t("accounting.common.amount"),
              render: (row) => formatMoney(row.amount),
            },
            {
              key: "unallocated_minor",
              label: t("accounting.payments.unallocated"),
              render: (row) => formatMoney((row.unallocated_minor || 0) / 100),
            },
            { key: "status", label: t("accounting.common.status"), render: (row) => <StatusBadge value={row.status} /> },
          ]}
          rows={entries}
        />
      </Card>

      <Card className="mt-6" title={t("accounting.payments.unallocated")}>
        <SimpleTable
          emptyMessage={t("accounting.payments.empty")}
          columns={[
            { key: "entry_no", label: t("accounting.payments.entryNo") },
            { key: "entry_date", label: t("accounting.common.date") },
            { key: "party_name", label: t("accounting.payments.party") },
            {
              key: "unallocated_minor",
              label: t("accounting.common.amount"),
              render: (row) => formatMoney((row.unallocated_minor || 0) / 100),
            },
          ]}
          rows={unallocated}
        />
      </Card>
    </Page>
  );
}
