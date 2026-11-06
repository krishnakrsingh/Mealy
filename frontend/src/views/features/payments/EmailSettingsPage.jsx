import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import useSWR from "swr";
import { toast } from "react-hot-toast";
import Page from "../../../components/Page";
import "../../../i18n/features/payments";
import { emailTemplatesApi, errorMessage, fetcher } from "./api";
import {
  Card,
  DangerButton,
  ErrorState,
  Field,
  GhostButton,
  LoadingState,
  PrimaryButton,
  inputClass,
} from "./ui";

const EMPTY_SETTINGS = {
  host: "",
  port: 587,
  username: "",
  password: "",
  from_name: "",
  from_email: "",
  use_tls: true,
  use_ssl: false,
};

export default function EmailSettingsPage() {
  const { t } = useTranslation("payments");

  const { data, error, isLoading, mutate } = useSWR("/email-templates/settings", fetcher);

  const [form, setForm] = useState(EMPTY_SETTINGS);
  const [saving, setSaving] = useState(false);
  const [testTo, setTestTo] = useState("");

  useEffect(() => {
    const settings = data?.data?.settings;
    if (!settings) return;
    setForm((current) => ({
      ...current,
      host: settings.host || "",
      port: settings.port || 587,
      username: settings.username || "",
      from_name: settings.from_name || "",
      from_email: settings.from_email || "",
      use_tls: Boolean(settings.use_tls),
      use_ssl: Boolean(settings.use_ssl),
    }));
  }, [data]);

  const set = (key) => (event) => {
    const target = event?.target;
    const value = target?.type === "checkbox" ? target.checked : target?.value;
    setForm((current) => ({ ...current, [key]: value }));
  };

  const onSubmit = async (event) => {
    event.preventDefault();
    if (!form.host?.trim()) {
      toast.error(t("common.required"));
      return;
    }
    setSaving(true);
    try {
      const payload = { ...form, port: Number(form.port) || 587 };
      if (!payload.password) delete payload.password;
      await emailTemplatesApi.saveSettings(payload);
      toast.success(t("email_settings.saved"));
      setForm((current) => ({ ...current, password: "" }));
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setSaving(false);
    }
  };

  const onDelete = async () => {
    try {
      await emailTemplatesApi.deleteSettings();
      toast.success(t("email_settings.deleted"));
      setForm(EMPTY_SETTINGS);
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  const onTest = async (event) => {
    event.preventDefault();
    if (!testTo?.trim()) {
      toast.error(t("common.required"));
      return;
    }
    try {
      const res = await emailTemplatesApi.test({ to: testTo });
      const result = res.data?.data;
      if (result?.status === "sent") toast.success(t("common.sent"));
      else toast.error(result?.note || result?.error || t("common.error"));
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

  const transport = data?.data?.transport || {};
  const fromName = data?.data?.from_name || "";

  return (
    <Page>
      <div className="mb-6">
        <h3 className="text-2xl text-restro-text">{t("email_settings.title")}</h3>
        <p className="text-sm text-gray-500">{t("email_settings.subtitle")}</p>
      </div>

      <Card title={t("email_settings.title")}>
        <form onSubmit={onSubmit} className="grid gap-4 md:grid-cols-2">
          <Field label={t("email_settings.host")}>
            <input className={inputClass} value={form.host} onChange={set("host")} />
          </Field>
          <Field label={t("email_settings.port")}>
            <input
              className={inputClass}
              type="number"
              min="1"
              max="65535"
              value={form.port}
              onChange={set("port")}
            />
          </Field>
          <Field label={t("email_settings.username")}>
            <input className={inputClass} value={form.username} onChange={set("username")} />
          </Field>
          <Field
            label={t("email_settings.password")}
            hint={
              data?.data?.settings?.credentials_configured
                ? t("common.configured")
                : t("common.not_configured")
            }
          >
            <input
              className={inputClass}
              type="password"
              autoComplete="new-password"
              value={form.password}
              onChange={set("password")}
            />
          </Field>
          <Field label={t("email_settings.from_name")}>
            <input className={inputClass} value={form.from_name} onChange={set("from_name")} />
          </Field>
          <Field label={t("email_settings.from_email")}>
            <input className={inputClass} value={form.from_email} onChange={set("from_email")} />
          </Field>

          <div className="flex flex-wrap items-center gap-4 md:col-span-2">
            <label className="flex items-center gap-2 text-sm text-restro-text">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={Boolean(form.use_tls)}
                onChange={set("use_tls")}
              />
              {t("email_settings.tls")}
            </label>
            <label className="flex items-center gap-2 text-sm text-restro-text">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={Boolean(form.use_ssl)}
                onChange={set("use_ssl")}
              />
              {t("email_settings.ssl")}
            </label>
          </div>

          <div className="flex gap-2 md:col-span-2">
            <PrimaryButton type="submit" disabled={saving}>
              {saving ? t("common.loading") : t("common.save")}
            </PrimaryButton>
            <GhostButton type="button" onClick={onDelete}>
              {t("common.delete")}
            </GhostButton>
          </div>
        </form>
      </Card>

      <Card title={t("email_settings.test_email")}>
        <form onSubmit={onTest} className="flex flex-wrap items-end gap-3">
          <div className="min-w-[260px] flex-1">
            <Field label={t("common.send")}>
              <input
                className={inputClass}
                value={testTo}
                onChange={(e) => setTestTo(e.target.value)}
              />
            </Field>
          </div>
          <PrimaryButton type="submit">{t("common.send")}</PrimaryButton>
        </form>
      </Card>

      <Card title={t("common.source")}>
        <ul className="list-disc pl-5 text-sm text-restro-text">
          <li>
            {t("common.from")}: {fromName || "-"}
          </li>
          <li>
            {transport.configured
              ? transport.source === "tenant"
                ? t("email_settings.tenant_smtp")
                : t("email_settings.platform_smtp")
              : t("email_settings.not_configured")}
          </li>
        </ul>
      </Card>
    </Page>
  );
}
