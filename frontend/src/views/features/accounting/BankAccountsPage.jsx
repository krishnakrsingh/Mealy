import React, { useState } from "react";
import Page from "../../../components/Page";
import toast from "react-hot-toast";
import { IconPlus, IconRefresh } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useAccountingTranslation } from "../../../i18n/features/accounting";
import { createBankAccount, useAccounts, useBankAccounts } from "./api";
import { Card, ErrorState, Field, LoadingState, PageHeader, SimpleTable, StatusBadge, formatMoney } from "./ui";

export default function BankAccountsPage() {
  const { t } = useAccountingTranslation();
  const { data: accounts, error, isLoading, mutate } = useBankAccounts();
  const { data: chartAccounts } = useAccounts({ is_active: 1 });
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ name: "", account_id: "", bank_name: "", account_number: "" });

  const handleCreate = async (event) => {
    event.preventDefault();
    try {
      await createBankAccount({
        name: form.name,
        account_id: Number(form.account_id),
        bank_name: form.bank_name || undefined,
        account_number: form.account_number || undefined,
      });
      toast.success(t("accounting.bank.add"));
      setShowForm(false);
      setForm({ name: "", account_id: "", bank_name: "", account_number: "" });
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
        title={t("accounting.bank.title")}
        subtitle={t("accounting.bank.subtitle")}
        actions={
          <>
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
              <IconPlus size={16} stroke={iconStroke} /> {t("accounting.bank.add")}
            </button>
          </>
        }
      />

      {showForm && (
        <Card className="mt-6" title={t("accounting.bank.add")}>
          <form onSubmit={handleCreate} className="grid grid-cols-1 gap-4 md:grid-cols-4">
            <Field label={t("accounting.common.name")}>
              <input
                className="input input-bordered input-sm w-full"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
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
                {(chartAccounts || [])
                  .filter((account) => Number(account.is_postable) === 1)
                  .map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.code} — {account.name}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label={t("accounting.common.name")}>
              <input
                className="input input-bordered input-sm w-full"
                value={form.bank_name}
                onChange={(e) => setForm({ ...form, bank_name: e.target.value })}
              />
            </Field>
            <Field label={t("accounting.payments.reference")}>
              <input
                className="input input-bordered input-sm w-full"
                value={form.account_number}
                onChange={(e) => setForm({ ...form, account_number: e.target.value })}
              />
            </Field>
            <div className="md:col-span-4">
              <button type="submit" className="rounded-lg bg-restro-green px-3 py-2 text-sm font-semibold text-white">
                {t("accounting.common.create")}
              </button>
            </div>
          </form>
        </Card>
      )}

      <Card className="mt-6" title={t("accounting.bank.accounts")}>
        <SimpleTable
          emptyMessage={t("accounting.bank.empty")}
          columns={[
            { key: "name", label: t("accounting.common.name") },
            { key: "bank_name", label: t("accounting.common.name") },
            { key: "account_number", label: t("accounting.payments.reference") },
            { key: "account_code", label: t("accounting.accounts.code") },
            {
              key: "current_balance",
              label: t("accounting.common.total"),
              render: (row) => formatMoney(row.current_balance),
            },
            {
              key: "is_active",
              label: t("accounting.common.status"),
              render: (row) => (
                <StatusBadge
                  value={row.is_active ? t("accounting.common.yes") : t("accounting.common.no")}
                  tone={row.is_active ? "bg-emerald-50 text-emerald-700" : "bg-restro-bg-gray text-restro-text"}
                />
              ),
            },
          ]}
          rows={accounts}
        />
      </Card>
    </Page>
  );
}
