import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import useSWR from "swr";
import { toast } from "react-hot-toast";
import { IconTrash } from "@tabler/icons-react";
import Page from "../../../components/Page";
import "../../../i18n/features/payments";
import { emailTemplatesApi, errorMessage, fetcher } from "./api";
import {
  Card,
  DangerButton,
  EmptyState,
  ErrorState,
  Field,
  GhostButton,
  LoadingState,
  PrimaryButton,
  inputClass,
} from "./ui";

const EMPTY_TEMPLATE = {
  template_key: "",
  name: "",
  subject: "",
  body: "",
  is_active: true,
};

export default function EmailTemplatesPage() {
  const { t } = useTranslation("payments");

  const { data, error, isLoading, mutate } = useSWR("/email-templates", fetcher);

  const [form, setForm] = useState(EMPTY_TEMPLATE);
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState("");

  const templates = data?.data || [];

  const set = (key) => (event) => {
    const target = event?.target;
    const value = target?.type === "checkbox" ? target.checked : target?.value;
    setForm((current) => ({ ...current, [key]: value }));
  };

  const onSubmit = async (event) => {
    event.preventDefault();
    if (!form.template_key?.trim() || !form.subject?.trim() || !form.body?.trim()) {
      toast.error(t("common.required"));
      return;
    }
    setSaving(true);
    try {
      if (editingId) {
        await emailTemplatesApi.update(editingId, form);
      } else {
        await emailTemplatesApi.create(form);
      }
      toast.success(t("email_templates.saved"));
      setForm(EMPTY_TEMPLATE);
      setEditingId(null);
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setSaving(false);
    }
  };

  const onDelete = async (id) => {
    try {
      await emailTemplatesApi.remove(id);
      toast.success(t("email_templates.deleted"));
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  if (isLoading) return <Page><LoadingState label={t("common.loading")} /></Page>;
  if (error) {
    return (
      <Page>
        <ErrorState label={t("common.error")} onRetry={() => mutate()} />
      </Page>
    );
  }

  return (
    <Page>
      <div className="mb-6">
        <h3 className="text-2xl text-restro-text">{t("email_templates.title")}</h3>
        <p className="text-sm text-gray-500">{t("email_templates.subtitle")}</p>
      </div>

      <Card title={editingId ? t("common.edit") : t("common.create")}>
        <form onSubmit={onSubmit} className="grid gap-4 md:grid-cols-2">
          <Field label={t("email_templates.key")}>
            <input
              className={inputClass}
              value={form.template_key}
              onChange={set("template_key")}
              placeholder="order.paid"
            />
          </Field>
          <Field label={t("common.name")}>
            <input className={inputClass} value={form.name} onChange={set("name")} />
          </Field>
          <div className="md:col-span-2">
            <Field label={t("common.subject")}>
              <input className={inputClass} value={form.subject} onChange={set("subject")} />
            </Field>
          </div>
          <div className="md:col-span-2">
            <Field label={t("common.body")}>
              <textarea
                className={`${inputClass} min-h-[160px]`}
                value={form.body}
                onChange={set("body")}
              />
            </Field>
          </div>

          <div className="flex flex-wrap items-center gap-4 md:col-span-2">
            <label className="flex items-center gap-2 text-sm text-restro-text">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={Boolean(form.is_active)}
                onChange={set("is_active")}
              />
              {t("common.active")}
            </label>
          </div>

          <div className="flex gap-2 md:col-span-2">
            <PrimaryButton type="submit" disabled={saving}>
              {saving ? t("common.loading") : t("common.save")}
            </PrimaryButton>
            {editingId ? (
              <GhostButton
                type="button"
                onClick={() => {
                  setForm(EMPTY_TEMPLATE);
                  setEditingId(null);
                }}
              >
                {t("common.cancel")}
              </GhostButton>
            ) : null}
          </div>
        </form>
      </Card>

      <Card title={t("email_templates.title")}>
        {templates.length === 0 ? (
          <EmptyState label={t("email_templates.empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm w-full">
              <thead>
                <tr>
                  <th>{t("email_templates.key")}</th>
                  <th>{t("common.subject")}</th>
                  <th>{t("common.placeholders")}</th>
                  <th>{t("common.source")}</th>
                  <th>{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {templates.map((template) => (
                  <tr key={template.template_key}>
                    <td className="font-mono font-medium">{template.template_key}</td>
                    <td>{template.subject}</td>
                    <td className="text-xs text-gray-500">
                      {(template.variables || []).join(", ")}
                    </td>
                    <td>
                      {template.source === "tenant"
                        ? t("email_templates.own_template")
                        : t("email_templates.default_template")}
                    </td>
                    <td className="flex gap-2">
                      <GhostButton
                        type="button"
                        onClick={() => {
                          setEditingId(template.id);
                          setForm({
                            ...EMPTY_TEMPLATE,
                            ...template,
                            template_key: template.template_key,
                          });
                          setPreview(template.body || "");
                        }}
                      >
                        {t("common.edit")}
                      </GhostButton>
                      {template.id ? (
                        <DangerButton type="button" onClick={() => onDelete(template.id)}>
                          <IconTrash size={16} />
                        </DangerButton>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title={t("common.body")}>
        <pre className="whitespace-pre-wrap text-sm text-restro-text">{preview}</pre>
      </Card>
    </Page>
  );
}
