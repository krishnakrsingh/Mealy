import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import useSWR from "swr";
import { toast } from "react-hot-toast";
import { IconTrash } from "@tabler/icons-react";
import Page from "../../../components/Page";
import "../../../i18n/features/billing";
import { paymentsApi, errorMessage, fetcher } from "./api";
import {
  Card,
  DangerButton,
  EmptyState,
  ErrorState,
  Field,
  GhostButton,
  LoadingState,
  PrimaryButton,
  StatusBadge,
  inputClass,
} from "./ui";

const METHOD_TYPES = [
  "cash",
  "card",
  "upi",
  "netbanking",
  "wallet",
  "gift_card",
  "credit",
  "online",
  "aggregator",
  "other",
];

const GATEWAYS = ["razorpay", "stripe", "paystack", "sandbox"];

const EMPTY_METHOD = {
  title: "",
  code: "",
  method_type: "cash",
  gateway: "",
  gateway_mode: "sandbox",
  sort_order: 100,
  allow_partial: true,
  is_refundable: true,
  is_active: true,
  icon: "",
};

export default function PaymentMethodsPage() {
  const { t } = useTranslation("billing");

  const { data, error, isLoading, mutate } = useSWR(
    "/payments/methods?include_inactive=1",
    fetcher
  );
  const { data: credentials, mutate: mutateCredentials } = useSWR(
    "/payments/gateway-credentials",
    fetcher
  );

  const [form, setForm] = useState(EMPTY_METHOD);
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [gatewayForm, setGatewayForm] = useState({
    gateway: "razorpay",
    mode: "sandbox",
    key_id: "",
    key_secret: "",
    webhook_secret: "",
  });

  const set = (key) => (event) => {
    const target = event?.target;
    const value = target?.type === "checkbox" ? target.checked : target?.value;
    setForm((current) => ({ ...current, [key]: value }));
  };

  const onSubmit = async (event) => {
    event.preventDefault();
    if (!form.title?.trim() || !form.code?.trim()) {
      toast.error(t("common.required"));
      return;
    }
    setSaving(true);
    try {
      const payload = {
        ...form,
        gateway: form.gateway || null,
        sort_order: Number(form.sort_order) || 100,
      };
      if (editingId) {
        await paymentsApi.updateMethod(editingId, payload);
      } else {
        await paymentsApi.saveMethod(payload);
      }
      toast.success(t("payment_methods.created"));
      setForm(EMPTY_METHOD);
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
      await paymentsApi.deleteMethod(id);
      toast.success(t("payment_methods.deleted"));
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  const onSaveCredentials = async (event) => {
    event.preventDefault();
    try {
      const { key_id, key_secret, webhook_secret, ...rest } = gatewayForm;
      await paymentsApi.saveGatewayCredentials({
        ...rest,
        credentials: { key_id, key_secret, webhook_secret },
      });
      toast.success(t("payment_methods.credentials_saved"));
      setGatewayForm((c) => ({ ...c, key_id: "", key_secret: "", webhook_secret: "" }));
      mutateCredentials();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  const onDeleteCredentials = async (gateway) => {
    try {
      await paymentsApi.deleteGatewayCredentials(gateway);
      toast.success(t("payment_methods.credentials_deleted"));
      mutateCredentials();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  if (isLoading) return <Page><LoadingState label={t("common.loading")} /></Page>;
  if (error) {
    return (
      <Page>
        <ErrorState
          label={t("payment_methods.load_error")}
          onRetry={() => mutate()}
        />
      </Page>
    );
  }

  const methods = data?.data || [];
  const gatewayRows = credentials?.data || [];

  return (
    <Page>
      <div className="mb-6">
        <h3 className="text-2xl text-restro-text">{t("payment_methods.title")}</h3>
        <p className="text-sm text-gray-500">{t("payment_methods.subtitle")}</p>
      </div>

      <Card title={editingId ? t("common.edit") : t("common.create")}>
        <form onSubmit={onSubmit} className="grid gap-4 md:grid-cols-4">
          <Field label={t("common.name")}>
            <input
              className={inputClass}
              value={form.title}
              onChange={set("title")}
              placeholder={t("payment_methods.title_placeholder")}
            />
          </Field>
          <Field label={t("common.code")}>
            <input
              className={inputClass}
              value={form.code}
              onChange={set("code")}
              placeholder={t("payment_methods.code_placeholder")}
            />
          </Field>
          <Field label={t("payment_methods.method_type")}>
            <select className={inputClass} value={form.method_type} onChange={set("method_type")}>
              {METHOD_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("payment_methods.gateway")}>
            <select className={inputClass} value={form.gateway} onChange={set("gateway")}>
              <option value="">{t("common.none")}</option>
              {GATEWAYS.map((gateway) => (
                <option key={gateway} value={gateway}>
                  {gateway}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("payment_methods.gateway_mode")}>
            <select className={inputClass} value={form.gateway_mode} onChange={set("gateway_mode")}>
              <option value="sandbox">{t("payment_methods.sandbox")}</option>
              <option value="live">{t("payment_methods.live")}</option>
            </select>
          </Field>
          <Field label={t("payment_methods.sort_order")}>
            <input
              type="number"
              className={inputClass}
              value={form.sort_order}
              onChange={set("sort_order")}
            />
          </Field>
          <Field label={t("payment_methods.icon")}>
            <input className={inputClass} value={form.icon} onChange={set("icon")} />
          </Field>

          <div className="flex flex-wrap items-center gap-4 md:col-span-4">
            <label className="flex items-center gap-2 text-sm text-restro-text">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={Boolean(form.is_active)}
                onChange={set("is_active")}
              />
              {t("common.active")}
            </label>
            <label className="flex items-center gap-2 text-sm text-restro-text">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={Boolean(form.allow_partial)}
                onChange={set("allow_partial")}
              />
              {t("payment_methods.allow_partial")}
            </label>
            <label className="flex items-center gap-2 text-sm text-restro-text">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={Boolean(form.is_refundable)}
                onChange={set("is_refundable")}
              />
              {t("payment_methods.is_refundable")}
            </label>
          </div>

          <div className="flex gap-2 md:col-span-4">
            <PrimaryButton type="submit" disabled={saving}>
              {saving ? t("common.loading") : t("common.save")}
            </PrimaryButton>
            {editingId ? (
              <GhostButton
                type="button"
                onClick={() => {
                  setForm(EMPTY_METHOD);
                  setEditingId(null);
                }}
              >
                {t("common.cancel")}
              </GhostButton>
            ) : null}
          </div>
        </form>
      </Card>

      <Card>
        {methods.length === 0 ? (
          <EmptyState label={t("payment_methods.empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm table-zebra w-full">
              <thead>
                <tr>
                  <th>{t("common.name")}</th>
                  <th>{t("common.code")}</th>
                  <th>{t("payment_methods.method_type")}</th>
                  <th>{t("payment_methods.gateway")}</th>
                  <th>{t("payment_methods.gateway_mode")}</th>
                  <th>{t("common.status")}</th>
                  <th>{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {methods.map((method) => (
                  <tr key={method.id}>
                    <td className="font-medium">{method.title}</td>
                    <td className="font-mono">{method.code}</td>
                    <td>{method.method_type}</td>
                    <td>{method.gateway || "-"}</td>
                    <td>{method.gateway_mode}</td>
                    <td>
                      <StatusBadge active={Boolean(method.is_active)} />
                    </td>
                    <td className="flex gap-2">
                      <GhostButton
                        type="button"
                        onClick={() => {
                          setEditingId(method.id);
                          setForm({ ...EMPTY_METHOD, ...method, gateway: method.gateway || "" });
                        }}
                      >
                        {t("common.edit")}
                      </GhostButton>
                      <DangerButton type="button" onClick={() => onDelete(method.id)}>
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

      <Card
        title={t("payment_methods.credentials_title")}
        subtitle={t("payment_methods.credentials_subtitle")}
      >
        <form onSubmit={onSaveCredentials} className="grid gap-4 md:grid-cols-3">
          <Field label={t("payment_methods.gateway")}>
            <select
              className={inputClass}
              value={gatewayForm.gateway}
              onChange={(e) =>
                setGatewayForm((c) => ({ ...c, gateway: e.target.value }))
              }
            >
              {GATEWAYS.map((gateway) => (
                <option key={gateway} value={gateway}>
                  {gateway}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("payment_methods.gateway_mode")}>
            <select
              className={inputClass}
              value={gatewayForm.mode}
              onChange={(e) => setGatewayForm((c) => ({ ...c, mode: e.target.value }))}
            >
              <option value="sandbox">{t("payment_methods.sandbox")}</option>
              <option value="live">{t("payment_methods.live")}</option>
            </select>
          </Field>
          <Field label={t("payment_methods.key_id")}>
            <input
              className={inputClass}
              value={gatewayForm.key_id}
              onChange={(e) =>
                setGatewayForm((c) => ({ ...c, key_id: e.target.value }))
              }
            />
          </Field>
          <Field label={t("payment_methods.key_secret")}>
            <input
              type="password"
              className={inputClass}
              value={gatewayForm.key_secret}
              onChange={(e) =>
                setGatewayForm((c) => ({ ...c, key_secret: e.target.value }))
              }
            />
          </Field>
          <Field label={t("payment_methods.webhook_secret")}>
            <input
              type="password"
              className={inputClass}
              value={gatewayForm.webhook_secret}
              onChange={(e) =>
                setGatewayForm((c) => ({ ...c, webhook_secret: e.target.value }))
              }
            />
          </Field>
          <div className="flex items-end">
            <PrimaryButton type="submit">{t("common.save")}</PrimaryButton>
          </div>
        </form>

        <p className="mt-3 text-xs text-gray-500">{t("payment_methods.mode_note")}</p>

        <div className="mt-4">
          {gatewayRows.length === 0 ? (
            <EmptyState label={t("payment_methods.credentials_empty")} />
          ) : (
            <div className="overflow-x-auto">
              <table className="table table-sm w-full">
                <thead>
                  <tr>
                    <th>{t("payment_methods.gateway")}</th>
                    <th>{t("payment_methods.gateway_mode")}</th>
                    <th>{t("common.status")}</th>
                    <th>{t("common.actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {gatewayRows.map((row) => (
                    <tr key={row.id}>
                      <td className="font-mono">{row.gateway}</td>
                      <td>{row.mode}</td>
                      <td>
                        {row.configured
                          ? t("payment_methods.configured")
                          : t("payment_methods.not_configured")}
                      </td>
                      <td>
                        <DangerButton
                          type="button"
                          onClick={() => onDeleteCredentials(row.gateway)}
                        >
                          <IconTrash size={16} />
                        </DangerButton>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Card>
    </Page>
  );
}
