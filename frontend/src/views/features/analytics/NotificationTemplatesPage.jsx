import React, { useMemo, useState } from "react";
import Page from "../../../components/Page";
import toast from "react-hot-toast";
import { IconRefresh, IconTrash } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useAnalyticsTranslation } from "../../../i18n/features/analytics";
import {
  createNotificationTemplate,
  deleteNotificationTemplate,
  updateNotificationTemplate,
  useNotificationTemplates,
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

const CHANNELS = ["in_app", "email", "sms", "whatsapp", "push"];

const EMPTY_FORM = {
  id: null,
  event_key: "",
  channel: "in_app",
  name: "",
  subject_template: "",
  body_template: "",
  is_active: true,
};

export default function NotificationTemplatesPage() {
  const { t } = useAnalyticsTranslation();
  const { data: templates, error, isLoading, mutate } = useNotificationTemplates();
  const [form, setForm] = useState(EMPTY_FORM);

  const tenantTemplates = useMemo(
    () => templates.filter((template) => template.source === "tenant"),
    [templates]
  );

  const handleSubmit = async (event) => {
    event.preventDefault();
    try {
      if (form.id) {
        await updateNotificationTemplate(form.id, {
          event_key: form.event_key,
          channel: form.channel,
          name: form.name,
          subject_template: form.subject_template,
          body_template: form.body_template,
          is_active: form.is_active,
        });
      } else {
        await createNotificationTemplate({
          event_key: form.event_key,
          channel: form.channel,
          name: form.name,
          subject_template: form.subject_template,
          body_template: form.body_template,
          is_active: form.is_active,
        });
      }
      toast.success(t("analytics.templates.saved"));
      setForm(EMPTY_FORM);
      await mutate();
    } catch (requestError) {
      console.error(requestError);
      toast.error(requestError?.response?.data?.message || t("analytics.common.error"));
    }
  };

  const handleDelete = async (id) => {
    try {
      await deleteNotificationTemplate(id);
      toast.success(t("analytics.templates.deleted"));
      await mutate();
    } catch (requestError) {
      console.error(requestError);
      toast.error(t("analytics.common.error"));
    }
  };

  const editTemplate = (template) => {
    setForm({
      id: template.id,
      event_key: template.event_key,
      channel: template.channel,
      name: template.name || "",
      subject_template: template.subject_template || "",
      body_template: template.body_template || "",
      is_active: Number(template.is_active) === 1,
    });
  };

  return (
    <Page className="px-8 py-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-restro-text">{t("analytics.templates.title")}</h3>
          <p className="mt-1 text-sm text-restro-gray">{t("analytics.templates.subtitle")}</p>
        </div>
        <button
          type="button"
          onClick={mutate}
          className="flex items-center gap-2 rounded-lg border border-restro-border-green bg-restro-bg-gray px-3 py-2 text-sm font-semibold text-restro-text"
        >
          <IconRefresh size={16} stroke={iconStroke} /> {t("analytics.common.refresh")}
        </button>
      </div>

      <Card className="mt-6" title={form.id ? t("analytics.templates.editTemplate") : t("analytics.templates.newTemplate")}>
        <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={t("analytics.templates.eventKey")}>
            <input
              required
              className="input input-bordered input-sm w-full bg-transparent"
              value={form.event_key}
              onChange={(event) => setForm({ ...form, event_key: event.target.value })}
            />
          </Field>
          <Field label={t("analytics.templates.channel")}>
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
          <Field label={t("analytics.common.name")}>
            <input
              className="input input-bordered input-sm w-full bg-transparent"
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
            />
          </Field>
          <Field label={t("analytics.templates.active")}>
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
          <div className="sm:col-span-2">
            <Field label={t("analytics.templates.subject")}>
              <input
                className="input input-bordered input-sm w-full bg-transparent"
                value={form.subject_template}
                onChange={(event) => setForm({ ...form, subject_template: event.target.value })}
              />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field label={t("analytics.templates.body")} hint="Use {{variable}} placeholders.">
              <textarea
                rows={4}
                className="textarea textarea-bordered w-full bg-transparent"
                value={form.body_template}
                onChange={(event) => setForm({ ...form, body_template: event.target.value })}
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
        <ErrorState message={t("analytics.templates.error")} onRetry={mutate} />
      ) : !templates.length ? (
        <EmptyState message={t("analytics.templates.empty")} />
      ) : (
        <Card className="mt-6" title={t("analytics.templates.title")}>
          <SimpleTable
            columns={[
              { key: "event_key", label: t("analytics.templates.eventKey") },
              { key: "channel", label: t("analytics.templates.channel") },
              { key: "name", label: t("analytics.common.name") },
              {
                key: "source",
                label: t("analytics.templates.source"),
                render: (row) => (
                  <StatusBadge
                    value={
                      row.source === "tenant"
                        ? t("analytics.templates.sourceTenant")
                        : t("analytics.templates.sourceDefault")
                    }
                    tone={row.source === "tenant" ? "bg-sky-50 text-sky-700" : "bg-restro-bg-gray text-restro-text"}
                  />
                ),
              },
              {
                key: "variables",
                label: t("analytics.templates.variables"),
                render: (row) => (row.variables || []).join(", ") || "—",
              },
              {
                key: "actions",
                label: t("analytics.common.actions"),
                render: (row) =>
                  row.source === "tenant" ? (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => editTemplate(row)}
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
                  ) : (
                    <span className="text-xs text-restro-gray">—</span>
                  ),
              },
            ]}
            rows={templates}
          />
          {tenantTemplates.length === 0 && (
            <p className="mt-3 text-xs text-restro-gray">
              {t("analytics.templates.source")}: {t("analytics.templates.sourceDefault")}
            </p>
          )}
        </Card>
      )}
    </Page>
  );
}
