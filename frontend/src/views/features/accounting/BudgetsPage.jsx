import React, { useState } from "react";
import Page from "../../../components/Page";
import toast from "react-hot-toast";
import { IconPlus, IconRefresh } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useAccountingTranslation } from "../../../i18n/features/accounting";
import { createBudget, useAccounts, useBudgets, useBudgetVsActual } from "./api";
import { Card, ErrorState, Field, LoadingState, PageHeader, SimpleTable, StatusBadge, formatMoney } from "./ui";

const CONTROL_ACTIONS = ["warn", "stop", "ignore"];

export default function BudgetsPage() {
  const { t } = useAccountingTranslation();
  const { data: budgets, error, isLoading, mutate } = useBudgets();
  const { data: comparison } = useBudgetVsActual();
  const { data: accounts } = useAccounts({ is_active: 1 });
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    name: "",
    period_start: new Date().toISOString().slice(0, 7) + "-01",
    period_end: new Date().toISOString().slice(0, 10),
    account_id: "",
    planned_amount: "",
    control_action: "warn",
  });

  const handleCreate = async (event) => {
    event.preventDefault();
    try {
      await createBudget({
        name: form.name,
        period_start: form.period_start,
        period_end: form.period_end,
        items: [
          {
            account_id: Number(form.account_id),
            planned_amount: Number(form.planned_amount),
            control_action: form.control_action,
          },
        ],
      });
      toast.success(t("accounting.budgets.created"));
      setShowForm(false);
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
        title={t("accounting.budgets.title")}
        subtitle={t("accounting.budgets.subtitle")}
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
              <IconPlus size={16} stroke={iconStroke} /> {t("accounting.budgets.new")}
            </button>
          </>
        }
      />

      {showForm && (
        <Card className="mt-6" title={t("accounting.budgets.new")}>
          <form onSubmit={handleCreate} className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <Field label={t("accounting.common.name")}>
              <input
                className="input input-bordered input-sm w-full"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                required
              />
            </Field>
            <Field label={t("accounting.common.period")}>
              <input
                type="date"
                className="input input-bordered input-sm w-full"
                value={form.period_start}
                onChange={(e) => setForm({ ...form, period_start: e.target.value })}
                required
              />
            </Field>
            <Field label={t("accounting.common.period")}>
              <input
                type="date"
                className="input input-bordered input-sm w-full"
                value={form.period_end}
                onChange={(e) => setForm({ ...form, period_end: e.target.value })}
                required
              />
            </Field>
            <Field label={t("accounting.journal.account")}>
              <select
                className="select select-bordered select-sm w-full"
                value={form.account_id}
                onChange={(e) => setForm({ ...form, account_id: e.target.value })}
                required
              >
                <option value="">—</option>
                {(accounts || [])
                  .filter((account) => Number(account.is_postable) === 1)
                  .map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.code} — {account.name}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label={t("accounting.budgets.planned")}>
              <input
                type="number"
                min="0"
                step="0.01"
                className="input input-bordered input-sm w-full"
                value={form.planned_amount}
                onChange={(e) => setForm({ ...form, planned_amount: e.target.value })}
                required
              />
            </Field>
            <Field label={t("accounting.budgets.control")}>
              <select
                className="select select-bordered select-sm w-full"
                value={form.control_action}
                onChange={(e) => setForm({ ...form, control_action: e.target.value })}
              >
                {CONTROL_ACTIONS.map((action) => (
                  <option key={action} value={action}>
                    {t(`accounting.budgets.${action}`)}
                  </option>
                ))}
              </select>
            </Field>
            <div className="md:col-span-3">
              <button type="submit" className="rounded-lg bg-restro-green px-3 py-2 text-sm font-semibold text-white">
                {t("accounting.common.create")}
              </button>
            </div>
          </form>
        </Card>
      )}

      <Card className="mt-6" title={t("accounting.budgets.title")}>
        <SimpleTable
          emptyMessage={t("accounting.budgets.empty")}
          columns={[
            { key: "name", label: t("accounting.common.name") },
            { key: "period_start", label: t("accounting.common.period") },
            { key: "period_end", label: t("accounting.common.date") },
            { key: "status", label: t("accounting.common.status"), render: (row) => <StatusBadge value={row.status} /> },
            {
              key: "items",
              label: t("accounting.journal.lines"),
              render: (row) => (row.items || []).length,
            },
          ]}
          rows={budgets}
        />
      </Card>

      <Card className="mt-6" title={t("accounting.reports.budgetVsActual")}>
        <SimpleTable
          emptyMessage={t("accounting.budgets.empty")}
          columns={[
            { key: "account_code", label: t("accounting.accounts.code") },
            { key: "account_name", label: t("accounting.common.name") },
            { key: "planned", label: t("accounting.budgets.planned"), render: (row) => formatMoney(row.planned) },
            { key: "actual", label: t("accounting.budgets.actual"), render: (row) => formatMoney(row.actual) },
            { key: "variance", label: t("accounting.budgets.variance"), render: (row) => formatMoney(row.variance) },
            { key: "usage_percent", label: t("accounting.budgets.usage"), type: "number" },
          ]}
          rows={comparison?.rows || []}
        />
      </Card>
    </Page>
  );
}
