import React, { useState } from "react";
import Page from "../../../components/Page";
import toast from "react-hot-toast";
import { IconPlus, IconRefresh } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useAccountingTranslation } from "../../../i18n/features/accounting";
import { closeFiscalYear, createFiscalYear, useFiscalYears } from "./api";
import { Card, ErrorState, Field, LoadingState, PageHeader, SimpleTable, StatusBadge } from "./ui";

export default function FiscalYearsPage() {
  const { t } = useAccountingTranslation();
  const { data: years, error, isLoading, mutate } = useFiscalYears();
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ name: "", start_date: "", end_date: "" });

  const handleCreate = async (event) => {
    event.preventDefault();
    try {
      await createFiscalYear(form);
      toast.success(t("accounting.periods.created"));
      setShowForm(false);
      setForm({ name: "", start_date: "", end_date: "" });
      await mutate();
    } catch (requestError) {
      toast.error(requestError?.response?.data?.message || t("accounting.common.error"));
    }
  };

  const handleClose = async (id) => {
    try {
      await closeFiscalYear(id);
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
        title={t("accounting.periods.title")}
        subtitle={t("accounting.periods.subtitle")}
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
              <IconPlus size={16} stroke={iconStroke} /> {t("accounting.periods.fiscalYears")}
            </button>
          </>
        }
      />

      {showForm && (
        <Card className="mt-6" title={t("accounting.periods.fiscalYears")}>
          <form onSubmit={handleCreate} className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <Field label={t("accounting.common.name")}>
              <input
                className="input input-bordered input-sm w-full"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                required
              />
            </Field>
            <Field label={t("accounting.common.date")}>
              <input
                type="date"
                className="input input-bordered input-sm w-full"
                value={form.start_date}
                onChange={(e) => setForm({ ...form, start_date: e.target.value })}
                required
              />
            </Field>
            <Field label={t("accounting.common.date")}>
              <input
                type="date"
                className="input input-bordered input-sm w-full"
                value={form.end_date}
                onChange={(e) => setForm({ ...form, end_date: e.target.value })}
                required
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

      <Card className="mt-6" title={t("accounting.periods.fiscalYears")}>
        <SimpleTable
          emptyMessage={t("accounting.periods.empty")}
          columns={[
            { key: "name", label: t("accounting.common.name") },
            { key: "start_date", label: t("accounting.common.date") },
            { key: "end_date", label: t("accounting.common.period") },
            {
              key: "is_closed",
              label: t("accounting.common.status"),
              render: (row) => (
                <StatusBadge
                  value={row.is_closed ? t("accounting.periods.closed") : t("accounting.periods.open")}
                  tone={row.is_closed ? "bg-restro-bg-gray text-restro-text" : "bg-emerald-50 text-emerald-700"}
                />
              ),
            },
            {
              key: "actions",
              label: t("accounting.common.actions"),
              render: (row) =>
                row.is_closed ? (
                  "—"
                ) : (
                  <button
                    type="button"
                    onClick={() => handleClose(row.id)}
                    className="rounded-md border border-restro-border-green px-2 py-1 text-xs text-restro-text"
                  >
                    {t("accounting.common.close")}
                  </button>
                ),
            },
          ]}
          rows={years}
        />
      </Card>
    </Page>
  );
}
