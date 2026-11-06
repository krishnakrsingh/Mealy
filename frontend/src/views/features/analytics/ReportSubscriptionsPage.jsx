import React, { useState } from "react";
import Page from "../../../components/Page";
import toast from "react-hot-toast";
import { IconRefresh, IconSend, IconTrash } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useAnalyticsTranslation } from "../../../i18n/features/analytics";
import {
  createReportSubscription,
  deleteReportSubscription,
  sendReportSubscriptionNow,
  updateReportSubscription,
  useReportSubscriptions,
} from "./api";
import {
  Card,
  EmptyState,
  ErrorState,
  Field,
  LoadingState,
  SimpleTable,
  StatusBadge,
} from "./ui";

const FREQUENCIES = ["daily", "weekly", "monthly"];
const WEEKDAYS = [
  { value: 1, label: "Monday" },
  { value: 2, label: "Tuesday" },
  { value: 3, label: "Wednesday" },
  { value: 4, label: "Thursday" },
  { value: 5, label: "Friday" },
  { value: 6, label: "Saturday" },
  { value: 0, label: "Sunday" },
];

const EMPTY_FORM = {
  id: null,
  recipient_email: "",
  report_ids: "",
  frequency: "daily",
  send_time: "07:00:00",
  weekday: 1,
  day_of_month: 1,
  is_active: true,
};

export default function ReportSubscriptionsPage() {
  const { t } = useAnalyticsTranslation();
  const { data: subscriptions, error, isLoading, mutate } = useReportSubscriptions();
  const [form, setForm] = useState(EMPTY_FORM);

  const handleSubmit = async (event) => {
    event.preventDefault();
    try {
      const payload = {
        recipient_email: form.recipient_email,
        report_ids: form.report_ids
          .split(",")
          .map((value) => value.trim())
          .filter(Boolean),
        frequency: form.frequency,
        send_time: form.send_time,
        weekday: form.frequency === "weekly" ? Number(form.weekday) : null,
        day_of_month: form.frequency === "monthly" ? Number(form.day_of_month) : null,
        is_active: form.is_active,
      };

      if (form.id) {
        await updateReportSubscription(form.id, payload);
      } else {
        await createReportSubscription(payload);
      }

      toast.success(t("analytics.subscriptions.saved"));
      setForm(EMPTY_FORM);
      await mutate();
    } catch (requestError) {
      console.error(requestError);
      toast.error(requestError?.response?.data?.message || t("analytics.common.error"));
    }
  };

  const handleDelete = async (id) => {
    try {
      await deleteReportSubscription(id);
      toast.success(t("analytics.common.deleted"));
      await mutate();
    } catch (requestError) {
      console.error(requestError);
      toast.error(t("analytics.common.error"));
    }
  };

  const handleSendNow = async (id) => {
    try {
      await sendReportSubscriptionNow(id);
      toast.success(t("analytics.subscriptions.sentToast"));
      await mutate();
    } catch (requestError) {
      console.error(requestError);
      toast.error(requestError?.response?.data?.message || t("analytics.common.error"));
    }
  };

  return (
    <Page className="px-8 py-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-restro-text">{t("analytics.subscriptions.title")}</h3>
          <p className="mt-1 text-sm text-restro-gray">{t("analytics.subscriptions.subtitle")}</p>
        </div>
        <button
          type="button"
          onClick={mutate}
          className="flex items-center gap-2 rounded-lg border border-restro-border-green bg-restro-bg-gray px-3 py-2 text-sm font-semibold text-restro-text"
        >
          <IconRefresh size={16} stroke={iconStroke} /> {t("analytics.common.refresh")}
        </button>
      </div>

      <Card
        className="mt-6"
        title={form.id ? t("analytics.subscriptions.editSubscription") : t("analytics.subscriptions.newSubscription")}
      >
        <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={t("analytics.subscriptions.recipient")}>
            <input
              required
              type="email"
              className="input input-bordered input-sm w-full bg-transparent"
              value={form.recipient_email}
              onChange={(event) => setForm({ ...form, recipient_email: event.target.value })}
            />
          </Field>
          <Field label={t("analytics.subscriptions.frequency")}>
            <select
              className="select select-bordered select-sm w-full bg-transparent"
              value={form.frequency}
              onChange={(event) => setForm({ ...form, frequency: event.target.value })}
            >
              {FREQUENCIES.map((frequency) => (
                <option key={frequency} value={frequency}>
                  {t(`analytics.subscriptions.frequency${frequency.charAt(0).toUpperCase()}${frequency.slice(1)}`)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("analytics.subscriptions.sendTime")}>
            <input
              type="time"
              className="input input-bordered input-sm w-full bg-transparent"
              value={form.send_time}
              onChange={(event) => setForm({ ...form, send_time: event.target.value })}
            />
          </Field>
          {form.frequency === "weekly" && (
            <Field label={t("analytics.subscriptions.weekday")}>
              <select
                className="select select-bordered select-sm w-full bg-transparent"
                value={form.weekday}
                onChange={(event) => setForm({ ...form, weekday: event.target.value })}
              >
                {WEEKDAYS.map((weekday) => (
                  <option key={weekday.value} value={weekday.value}>
                    {weekday.label}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {form.frequency === "monthly" && (
            <Field label={t("analytics.subscriptions.dayOfMonth")}>
              <input
                type="number"
                min={1}
                max={31}
                className="input input-bordered input-sm w-full bg-transparent"
                value={form.day_of_month}
                onChange={(event) => setForm({ ...form, day_of_month: event.target.value })}
              />
            </Field>
          )}
          <div className="sm:col-span-2">
            <Field label={t("analytics.subscriptions.reports")}>
              <input
                className="input input-bordered input-sm w-full bg-transparent"
                value={form.report_ids}
                onChange={(event) => setForm({ ...form, report_ids: event.target.value })}
              />
            </Field>
          </div>
          <Field label={t("analytics.subscriptions.active")}>
            <label className="flex items-center gap-2 text-sm text-restro-text">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={form.is_active}
                onChange={(event) => setForm({ ...form, is_active: event.target.checked })}
              />
              {form.is_active ? t("analytics.common.yes") : t("analytics.common.no")}
            </label>
          </Field>
          <div className="flex items-end justify-end gap-2">
            {form.id && (
              <button
                type="button"
                onClick={() => setForm(EMPTY_FORM)}
                className="rounded-lg border border-restro-border-green bg-restro-bg-gray px-4 py-2 text-sm font-semibold text-restro-text"
              >
                {t("analytics.common.cancel")}
              </button>
            )}
            <button
              type="submit"
              className="rounded-lg border border-restro-border-green bg-restro-green px-4 py-2 text-sm font-semibold text-white"
            >
              {t("analytics.common.save")}
            </button>
          </div>
        </form>
      </Card>

      {isLoading ? (
        <LoadingState label={t("analytics.common.loading")} />
      ) : error ? (
        <ErrorState message={t("analytics.subscriptions.error")} onRetry={mutate} />
      ) : !subscriptions.length ? (
        <EmptyState message={t("analytics.subscriptions.empty")} />
      ) : (
        <Card className="mt-6" title={t("analytics.subscriptions.title")}>
          <SimpleTable
            columns={[
              { key: "recipient_email", label: t("analytics.subscriptions.recipient") },
              { key: "report_ids", label: t("analytics.subscriptions.reports") },
              {
                key: "frequency",
                label: t("analytics.subscriptions.frequency"),
                render: (row) => (
                  <StatusBadge
                    value={t(
                      `analytics.subscriptions.frequency${row.frequency.charAt(0).toUpperCase()}${row.frequency.slice(1)}`
                    )}
                  />
                ),
              },
              { key: "send_time", label: t("analytics.subscriptions.sendTime") },
              {
                key: "is_active",
                label: t("analytics.common.status"),
                render: (row) => (
                  <StatusBadge
                    value={row.is_active ? t("analytics.common.active") : t("analytics.common.inactive")}
                    tone={row.is_active ? "bg-emerald-50 text-emerald-700" : "bg-restro-bg-gray text-restro-text"}
                  />
                ),
              },
              { key: "last_sent_at", label: t("analytics.subscriptions.lastSent") },
              {
                key: "actions",
                label: t("analytics.common.actions"),
                render: (row) => (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => handleSendNow(row.id)}
                      className="flex items-center gap-1 rounded-md border border-restro-border-green px-2 py-1 text-xs text-restro-text"
                    >
                      <IconSend size={12} stroke={iconStroke} /> {t("analytics.subscriptions.sendNow")}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setForm({
                          ...EMPTY_FORM,
                          id: row.id,
                          recipient_email: row.recipient_email,
                          report_ids: row.report_ids || "",
                          frequency: row.frequency,
                          send_time: row.send_time,
                          weekday: row.weekday ?? 1,
                          day_of_month: row.day_of_month ?? 1,
                          is_active: Number(row.is_active) === 1,
                        })
                      }
                      className="rounded-md border border-restro-border-green px-2 py-1 text-xs text-restro-text"
                    >
                      {t("analytics.common.edit")}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(row.id)}
                      className="rounded-md border border-red-200 px-2 py-1 text-xs text-red-600"
                    >
                      <IconTrash size={12} stroke={iconStroke} />
                    </button>
                  </div>
                ),
              },
            ]}
            rows={subscriptions}
          />
        </Card>
      )}
    </Page>
  );
}
