import React, { useState } from "react";
import Page from "../../../components/Page";
import toast from "react-hot-toast";
import { IconRefresh, IconSend, IconTrash } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useAnalyticsTranslation } from "../../../i18n/features/analytics";
import {
  cancelCampaign,
  createCampaign,
  deleteCampaign,
  sendCampaign,
  updateCampaign,
  useCampaigns,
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

const CHANNELS = ["sms", "email", "whatsapp", "push"];
const AUDIENCES = ["all", "segment", "manual"];

const EMPTY_FORM = {
  id: null,
  name: "",
  channel: "sms",
  audience: "all",
  message_template: "",
  audience_filter: {},
  phones: "",
  min_visits: "",
  max_visits: "",
  min_spend: "",
  idle_days: "",
};

export default function CampaignsPage() {
  const { t } = useAnalyticsTranslation();
  const { data: campaigns, error, isLoading, mutate } = useCampaigns({ perPage: 50 });
  const [form, setForm] = useState(EMPTY_FORM);
  const [busyId, setBusyId] = useState(null);
  const [dryRun, setDryRun] = useState(false);

  const handleSubmit = async (event) => {
    event.preventDefault();
    try {
      const payload = {
        name: form.name,
        channel: form.channel,
        audience: form.audience,
        message_template: form.message_template,
      };

      if (form.audience === "manual") {
        payload.audience_filter = {
          phones: form.phones
            .split(",")
            .map((value) => value.trim())
            .filter(Boolean),
        };
      } else if (form.audience === "segment") {
        payload.audience_filter = {
          min_visits: form.min_visits === "" ? undefined : Number(form.min_visits),
          max_visits: form.max_visits === "" ? undefined : Number(form.max_visits),
          min_spend: form.min_spend === "" ? undefined : Number(form.min_spend),
          idle_days: form.idle_days === "" ? undefined : Number(form.idle_days),
        };
      } else {
        payload.audience_filter = undefined;
      }

      if (form.id) {
        await updateCampaign(form.id, payload);
      } else {
        await createCampaign(payload);
      }

      toast.success(t("analytics.campaigns.saved"));
      setForm(EMPTY_FORM);
      await mutate();
    } catch (requestError) {
      console.error(requestError);
      toast.error(requestError?.response?.data?.message || t("analytics.common.error"));
    }
  };

  const handleSend = async (campaign) => {
    setBusyId(campaign.id);
    try {
      const response = await sendCampaign(campaign.id, { dryRun });
      const report = response?.data?.data;
      toast.success(
        `${t("analytics.campaigns.sentToast")} ${report?.sent ?? 0} / ${
          report?.skipped ?? 0
        } skipped`
      );
      await mutate();
    } catch (requestError) {
      console.error(requestError);
      toast.error(requestError?.response?.data?.message || t("analytics.common.error"));
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id) => {
    try {
      await deleteCampaign(id);
      toast.success(t("analytics.campaigns.deleted"));
      await mutate();
    } catch (requestError) {
      console.error(requestError);
      toast.error(t("analytics.common.error"));
    }
  };

  const handleCancel = async (id) => {
    try {
      await cancelCampaign(id);
      toast.success(t("analytics.campaigns.cancelled"));
      await mutate();
    } catch (requestError) {
      console.error(requestError);
      toast.error(t("analytics.common.error"));
    }
  };

  return (
    <Page className="px-8 py-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-restro-text">{t("analytics.campaigns.title")}</h3>
          <p className="mt-1 text-sm text-restro-gray">{t("analytics.campaigns.subtitle")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-xs text-restro-text">
            <input
              type="checkbox"
              className="checkbox checkbox-sm"
              checked={dryRun}
              onChange={(event) => setDryRun(event.target.checked)}
            />
            {t("analytics.campaigns.dryRun")}
          </label>
          <button
            type="button"
            onClick={mutate}
            className="flex items-center gap-2 rounded-lg border border-restro-border-green bg-restro-bg-gray px-3 py-2 text-sm font-semibold text-restro-text"
          >
            <IconRefresh size={16} stroke={iconStroke} /> {t("analytics.common.refresh")}
          </button>
        </div>
      </div>

      <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
        {t("analytics.campaigns.consentNotice")}
      </p>

      <Card
        className="mt-6"
        title={form.id ? t("analytics.campaigns.editCampaign") : t("analytics.campaigns.newCampaign")}
      >
        <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={t("analytics.campaigns.name")}>
            <input
              required
              className="input input-bordered input-sm w-full bg-transparent"
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
            />
          </Field>
          <Field label={t("analytics.campaigns.channel")}>
            <select
              className="select select-bordered select-sm w-full bg-transparent"
              value={form.channel}
              onChange={(event) => setForm({ ...form, channel: event.target.value })}
            >
              {CHANNELS.map((channel) => (
                <option key={channel} value={channel}>
                  {channel}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("analytics.campaigns.audience")}>
            <select
              className="select select-bordered select-sm w-full bg-transparent"
              value={form.audience}
              onChange={(event) => setForm({ ...form, audience: event.target.value })}
            >
              {AUDIENCES.map((audience) => (
                <option key={audience} value={audience}>
                  {t(
                    audience === "all"
                      ? "analytics.campaigns.audienceAll"
                      : audience === "segment"
                      ? "analytics.campaigns.audienceSegment"
                      : "analytics.campaigns.audienceManual"
                  )}
                </option>
              ))}
            </select>
          </Field>

          {form.audience === "manual" && (
            <div className="sm:col-span-2">
              <Field label={t("analytics.campaigns.audiencePhones")}>
                <input
                  className="input input-bordered input-sm w-full bg-transparent"
                  value={form.phones}
                  onChange={(event) => setForm({ ...form, phones: event.target.value })}
                />
              </Field>
            </div>
          )}

          {form.audience === "segment" && (
            <>
              <Field label={t("analytics.campaigns.audienceMinVisits")}>
                <input
                  type="number"
                  className="input input-bordered input-sm w-full bg-transparent"
                  value={form.min_visits}
                  onChange={(event) => setForm({ ...form, min_visits: event.target.value })}
                />
              </Field>
              <Field label={t("analytics.campaigns.audienceMaxVisits")}>
                <input
                  type="number"
                  className="input input-bordered input-sm w-full bg-transparent"
                  value={form.max_visits}
                  onChange={(event) => setForm({ ...form, max_visits: event.target.value })}
                />
              </Field>
              <Field label={t("analytics.campaigns.audienceMinSpend")}>
                <input
                  type="number"
                  className="input input-bordered input-sm w-full bg-transparent"
                  value={form.min_spend}
                  onChange={(event) => setForm({ ...form, min_spend: event.target.value })}
                />
              </Field>
              <Field label={t("analytics.campaigns.audienceIdleDays")}>
                <input
                  type="number"
                  className="input input-bordered input-sm w-full bg-transparent"
                  value={form.idle_days}
                  onChange={(event) => setForm({ ...form, idle_days: event.target.value })}
                />
              </Field>
            </>
          )}

          <div className="sm:col-span-2">
            <Field label={t("analytics.campaigns.message")} hint="Use {{name}}, {{visits}} and {{spend}}.">
              <textarea
                rows={4}
                className="textarea textarea-bordered w-full bg-transparent"
                value={form.message_template}
                onChange={(event) => setForm({ ...form, message_template: event.target.value })}
              />
            </Field>
          </div>

          <div className="sm:col-span-2 flex justify-end gap-2">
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
        <ErrorState message={t("analytics.campaigns.error")} onRetry={mutate} />
      ) : !campaigns.length ? (
        <EmptyState message={t("analytics.campaigns.empty")} />
      ) : (
        <Card className="mt-6" title={t("analytics.campaigns.title")}>
          <SimpleTable
            columns={[
              { key: "name", label: t("analytics.campaigns.name") },
              { key: "channel", label: t("analytics.campaigns.channel") },
              { key: "audience", label: t("analytics.campaigns.audience") },
              {
                key: "status",
                label: t("analytics.common.status"),
                render: (row) => (
                  <StatusBadge value={t(`analytics.campaigns.status.${row.status}`) || row.status} />
                ),
              },
              { key: "recipient_count", label: t("analytics.campaigns.recipients") },
              { key: "sent_at", label: t("analytics.campaigns.sent") },
              {
                key: "actions",
                label: t("analytics.common.actions"),
                render: (row) => (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busyId === row.id || row.status === "sent"}
                      onClick={() => handleSend(row)}
                      className="flex items-center gap-1 rounded-md border border-restro-border-green px-2 py-1 text-xs text-restro-text disabled:opacity-40"
                    >
                      <IconSend size={12} stroke={iconStroke} />
                      {busyId === row.id
                        ? t("analytics.campaigns.sending")
                        : t("analytics.campaigns.send")}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setForm({
                          ...EMPTY_FORM,
                          id: row.id,
                          name: row.name,
                          channel: row.channel,
                          audience: row.audience === "table_list" ? "manual" : row.audience,
                          message_template: row.message_template || "",
                        })
                      }
                      className="rounded-md border border-restro-border-green px-2 py-1 text-xs text-restro-text"
                    >
                      {t("analytics.common.edit")}
                    </button>
                    {row.status !== "sent" && row.status !== "cancelled" && (
                      <button
                        type="button"
                        onClick={() => handleCancel(row.id)}
                        className="rounded-md border border-amber-200 px-2 py-1 text-xs text-amber-700"
                      >
                        {t("analytics.campaigns.cancel")}
                      </button>
                    )}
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
            rows={campaigns}
          />
        </Card>
      )}
    </Page>
  );
}
