import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import useSWR from "swr";
import { toast } from "react-hot-toast";
import { IconTrash } from "@tabler/icons-react";
import Page from "../../../components/Page";
import "../../../i18n/features/payments";
import { socialApi, errorMessage, fetcher } from "./api";
import {
  Card,
  DangerButton,
  EmptyState,
  ErrorState,
  Field,
  GhostButton,
  LoadingState,
  ModeBadge,
  PrimaryButton,
  inputClass,
} from "./ui";

const EMPTY_INTEGRATION = {
  channel: "facebook",
  account_id: "",
  account_name: "",
  access_token: "",
  mode: "sandbox",
};

export default function SocialIntegrationsPage() {
  const { t } = useTranslation("payments");

  const { data, error, isLoading, mutate } = useSWR("/social/integrations", fetcher);

  const [form, setForm] = useState(EMPTY_INTEGRATION);
  const [saving, setSaving] = useState(false);

  const integrations = data?.data || [];

  const set = (key) => (event) => {
    const target = event?.target;
    const value = target?.type === "checkbox" ? target.checked : target?.value;
    setForm((current) => ({ ...current, [key]: value }));
  };

  const onSubmit = async (event) => {
    event.preventDefault();
    if (!form.account_id?.trim()) {
      toast.error(t("common.required"));
      return;
    }
    setSaving(true);
    try {
      await socialApi.createIntegration(form);
      toast.success(t("social_integrations.saved"));
      setForm(EMPTY_INTEGRATION);
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setSaving(false);
    }
  };

  const onDelete = async (id) => {
    try {
      await socialApi.removeIntegration(id);
      toast.success(t("social_integrations.deleted"));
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
        <h3 className="text-2xl text-restro-text">{t("social_integrations.title")}</h3>
        <p className="text-sm text-gray-500">{t("social_integrations.subtitle")}</p>
      </div>

      <Card title={t("common.connect")}>
        <form onSubmit={onSubmit} className="grid gap-4 md:grid-cols-2">
          <Field label={t("common.channel")}>
            <select className={inputClass} value={form.channel} onChange={set("channel")}>
              <option value="facebook">Facebook</option>
              <option value="instagram">Instagram</option>
            </select>
          </Field>
          <Field label={t("common.mode")}>
            <select className={inputClass} value={form.mode} onChange={set("mode")}>
              <option value="sandbox">{t("common.sandbox")}</option>
              <option value="live">{t("common.live")}</option>
            </select>
          </Field>
          <Field label={t("social_integrations.account_id")}>
            <input className={inputClass} value={form.account_id} onChange={set("account_id")} />
          </Field>
          <Field label={t("social_integrations.account_name")}>
            <input
              className={inputClass}
              value={form.account_name}
              onChange={set("account_name")}
            />
          </Field>
          <div className="md:col-span-2">
            <Field label={t("social_integrations.access_token")}>
              <input
                className={inputClass}
                type="password"
                autoComplete="off"
                value={form.access_token}
                onChange={set("access_token")}
              />
            </Field>
          </div>

          <div className="flex gap-2 md:col-span-2">
            <PrimaryButton type="submit" disabled={saving}>
              {saving ? t("common.loading") : t("common.connect")}
            </PrimaryButton>
          </div>
        </form>
      </Card>

      <Card title={t("social_integrations.title")}>
        {integrations.length === 0 ? (
          <EmptyState label={t("social_integrations.empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm w-full">
              <thead>
                <tr>
                  <th>{t("common.channel")}</th>
                  <th>{t("common.account")}</th>
                  <th>{t("common.mode")}</th>
                  <th>{t("common.token")}</th>
                  <th>{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {integrations.map((integration) => (
                  <tr key={integration.id}>
                    <td className="font-medium">{integration.channel}</td>
                    <td>
                      {integration.account_name || integration.account_id}
                      <span className="block text-xs text-gray-500">
                        {integration.account_id}
                      </span>
                    </td>
                    <td>
                      <ModeBadge mode={integration.mode} />
                    </td>
                    <td>
                      {integration.credentials_configured
                        ? t("common.configured")
                        : t("common.not_configured")}
                    </td>
                    <td className="flex gap-2">
                      <DangerButton type="button" onClick={() => onDelete(integration.id)}>
                        <IconTrash size={16} />
                      </DangerButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </Page>
  );
}
