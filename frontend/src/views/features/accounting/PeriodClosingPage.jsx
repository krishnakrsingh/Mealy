import React, { useState } from "react";
import Page from "../../../components/Page";
import toast from "react-hot-toast";
import { IconLock, IconLockOpen, IconPlus, IconRefresh } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useAccountingTranslation } from "../../../i18n/features/accounting";
import {
  closePeriod,
  createPeriod,
  lockPeriod,
  submitPeriodClose,
  unlockPeriod,
  usePeriods,
} from "./api";
import { Card, ErrorState, Field, LoadingState, PageHeader, SimpleTable, StatusBadge } from "./ui";

export default function PeriodClosingPage() {
  const { t } = useAccountingTranslation();
  const { data: periods, error, isLoading, mutate } = usePeriods();
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    name: "",
    period_start: new Date().toISOString().slice(0, 8) + "01",
    period_end: new Date().toISOString().slice(0, 10),
  });

  const run = async (action, successKey) => {
    try {
      await action();
      if (successKey) toast.success(t(successKey));
      await mutate();
    } catch (requestError) {
      toast.error(requestError?.response?.data?.message || t("accounting.common.error"));
    }
  };

  const handleCreate = async (event) => {
    event.preventDefault();
    await run(() => createPeriod(form), "accounting.periods.created");
    setShowForm(false);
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
              <IconPlus size={16} stroke={iconStroke} /> {t("accounting.periods.addPeriod")}
            </button>
          </>
        }
      />

      {showForm && (
        <Card className="mt-6" title={t("accounting.periods.addPeriod")}>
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
            <div className="md:col-span-3">
              <button type="submit" className="rounded-lg bg-restro-green px-3 py-2 text-sm font-semibold text-white">
                {t("accounting.common.create")}
              </button>
            </div>
          </form>
        </Card>
      )}

      <Card className="mt-6" title={t("accounting.periods.periods")}>
        <SimpleTable
          emptyMessage={t("accounting.periods.empty")}
          columns={[
            { key: "name", label: t("accounting.common.name") },
            { key: "period_start", label: t("accounting.common.date") },
            { key: "period_end", label: t("accounting.common.period") },
            { key: "status", label: t("accounting.common.status"), render: (row) => <StatusBadge value={row.status} /> },
            {
              key: "actions",
              label: t("accounting.common.actions"),
              render: (row) => (
                <div className="flex flex-wrap gap-1">
                  {row.status === "open" && (
                    <button
                      type="button"
                      onClick={() => run(() => lockPeriod(row.id))}
                      className="flex items-center gap-1 rounded-md border border-restro-border-green px-2 py-1 text-xs text-restro-text"
                    >
                      <IconLock size={12} stroke={iconStroke} /> {t("accounting.periods.lock")}
                    </button>
                  )}
                  {row.status === "locked" && (
                    <>
                      <button
                        type="button"
                        onClick={() => run(() => unlockPeriod(row.id))}
                        className="flex items-center gap-1 rounded-md border border-restro-border-green px-2 py-1 text-xs text-restro-text"
                      >
                        <IconLockOpen size={12} stroke={iconStroke} /> {t("accounting.periods.unlock")}
                      </button>
                      <button
                        type="button"
                        onClick={() => run(() => closePeriod(row.id), "accounting.periods.closed")}
                        className="rounded-md border border-restro-border-green px-2 py-1 text-xs text-restro-text"
                      >
                        {t("accounting.periods.buildClose")}
                      </button>
                      <button
                        type="button"
                        onClick={() => run(() => submitPeriodClose(row.id), "accounting.periods.closed")}
                        className="rounded-md border border-restro-border-green px-2 py-1 text-xs text-restro-text"
                      >
                        {t("accounting.periods.submitClose")}
                      </button>
                    </>
                  )}
                </div>
              ),
            },
          ]}
          rows={periods}
        />
      </Card>
    </Page>
  );
}

