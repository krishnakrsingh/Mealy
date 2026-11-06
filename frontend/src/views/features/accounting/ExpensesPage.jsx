import React, { useState } from "react";
import Page from "../../../components/Page";
import toast from "react-hot-toast";
import { IconPlus, IconRefresh, IconTrash } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useAccountingTranslation } from "../../../i18n/features/accounting";
import { createExpense, deleteExpense, useExpenseSummary, useExpenses } from "./api";
import { Card, ErrorState, Field, LoadingState, PageHeader, SimpleTable, StatusBadge, formatMoney } from "./ui";

export default function ExpensesPage() {
  const { t } = useAccountingTranslation();
  const { data: expenses, error, isLoading, mutate } = useExpenses();
  const { data: summary, mutate: mutateSummary } = useExpenseSummary();
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    category: "",
    description: "",
    amount: "",
    expense_date: new Date().toISOString().slice(0, 10),
    vendor: "",
    payment_method: "",
    scope: "outlet",
  });

  const handleCreate = async (event) => {
    event.preventDefault();
    try {
      await createExpense({
        category: form.category,
        description: form.description || undefined,
        amount: Number(form.amount),
        expense_date: form.expense_date,
        vendor: form.vendor || undefined,
        payment_method: form.payment_method || undefined,
        scope: form.scope,
      });
      toast.success(t("accounting.expenses.created"));
      setShowForm(false);
      setForm({
        category: "",
        description: "",
        amount: "",
        expense_date: new Date().toISOString().slice(0, 10),
        vendor: "",
        payment_method: "",
        scope: "outlet",
      });
      await Promise.all([mutate(), mutateSummary()]);
    } catch (requestError) {
      toast.error(requestError?.response?.data?.message || t("accounting.common.error"));
    }
  };

  const handleDelete = async (id) => {
    try {
      await deleteExpense(id);
      await Promise.all([mutate(), mutateSummary()]);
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
        title={t("accounting.expenses.title")}
        subtitle={t("accounting.expenses.subtitle")}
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
              <IconPlus size={16} stroke={iconStroke} /> {t("accounting.expenses.new")}
            </button>
          </>
        }
      />

      {showForm && (
        <Card className="mt-6" title={t("accounting.expenses.new")}>
          <form onSubmit={handleCreate} className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <Field label={t("accounting.expenses.category")}>
              <input
                className="input input-bordered input-sm w-full"
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                required
              />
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
            <Field label={t("accounting.common.date")}>
              <input
                type="date"
                className="input input-bordered input-sm w-full"
                value={form.expense_date}
                onChange={(e) => setForm({ ...form, expense_date: e.target.value })}
                required
              />
            </Field>
            <Field label={t("accounting.common.description")}>
              <input
                className="input input-bordered input-sm w-full"
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
              />
            </Field>
            <Field label={t("accounting.expenses.vendor")}>
              <input
                className="input input-bordered input-sm w-full"
                value={form.vendor}
                onChange={(e) => setForm({ ...form, vendor: e.target.value })}
              />
            </Field>
            <Field label={t("accounting.expenses.paymentMethod")}>
              <input
                className="input input-bordered input-sm w-full"
                value={form.payment_method}
                onChange={(e) => setForm({ ...form, payment_method: e.target.value })}
              />
            </Field>
            <Field label={t("accounting.expenses.outlet")}>
              <select
                className="select select-bordered select-sm w-full"
                value={form.scope}
                onChange={(e) => setForm({ ...form, scope: e.target.value })}
              >
                <option value="outlet">{t("accounting.expenses.outlet")}</option>
                <option value="head_office">{t("accounting.expenses.headOffice")}</option>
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

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card title={t("accounting.expenses.title")}>
          <SimpleTable
            emptyMessage={t("accounting.expenses.empty")}
            columns={[
              { key: "expense_date", label: t("accounting.common.date") },
              { key: "category", label: t("accounting.expenses.category") },
              { key: "vendor", label: t("accounting.expenses.vendor") },
              { key: "amount", label: t("accounting.common.amount"), render: (row) => formatMoney(row.amount) },
              { key: "scope", label: t("accounting.expenses.outlet"), render: (row) => <StatusBadge value={row.scope} /> },
              {
                key: "actions",
                label: t("accounting.common.actions"),
                render: (row) => (
                  <button
                    type="button"
                    onClick={() => handleDelete(row.id)}
                    className="flex items-center gap-1 rounded-md border border-red-200 px-2 py-1 text-xs text-red-600"
                  >
                    <IconTrash size={12} stroke={iconStroke} /> {t("accounting.common.delete")}
                  </button>
                ),
              },
            ]}
            rows={expenses}
          />
        </Card>

        <Card title={t("accounting.expenses.monthlySummary")}>
          <SimpleTable
            emptyMessage={t("accounting.expenses.empty")}
            columns={[
              { key: "period", label: t("accounting.common.period") },
              { key: "amount", label: t("accounting.common.amount"), render: (row) => formatMoney(row.amount) },
              { key: "count", label: t("accounting.journal.lines"), type: "number" },
            ]}
            rows={summary?.months || []}
          />
        </Card>
      </div>
    </Page>
  );
}
