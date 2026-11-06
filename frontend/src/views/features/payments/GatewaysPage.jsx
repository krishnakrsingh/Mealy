import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import useSWR from "swr";
import { toast } from "react-hot-toast";
import { IconTrash, IconRefresh } from "@tabler/icons-react";
import Page from "../../../components/Page";
import "../../../i18n/features/payments";
import { gatewaysApi, errorMessage, fetcher } from "./api";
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

export default function GatewaysPage() {
  const { t } = useTranslation("payments");

  const { data, error, isLoading, mutate } = useSWR("/gateways", fetcher);
  const { data: credentialData, mutate: mutateCredentials } = useSWR(
    "/gateways/credentials",
    fetcher
  );

  const [selected, setSelected] = useState(null);
  const [values, setValues] = useState({});
  const [mode, setMode] = useState("sandbox");
  const [saving, setSaving] = useState(false);
  const [qr, setQr] = useState(null);
  const [qrAmount, setQrAmount] = useState("");
  const [qrInvoice, setQrInvoice] = useState("");

  const gateways = data?.data || [];
  const credentials = credentialData?.data || [];

  const openGateway = (gateway) => {
    setSelected(gateway);
    setMode(gateway.mode || "sandbox");
    setValues({});
  };

  const onSave = async (event) => {
    event.preventDefault();
    if (!selected) return;
    const payload = {};
    for (const [key, value] of Object.entries(values)) {
      if (value) payload[key] = value;
    }
    if (!Object.keys(payload).length) {
      toast.error(t("gateways.credentials_required"));
      return;
    }
    setSaving(true);
    try {
      await gatewaysApi.save(selected.gateway, { credentials: payload, mode });
      toast.success(t("gateways.save_ok"));
      setValues({});
      mutate();
      mutateCredentials();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setSaving(false);
    }
  };

  const onRotate = async () => {
    if (!selected) return;
    const payload = {};
    for (const [key, value] of Object.entries(values)) {
      if (value) payload[key] = value;
    }
    if (!Object.keys(payload).length) {
      toast.error(t("gateways.credentials_required"));
      return;
    }
    setSaving(true);
    try {
      await gatewaysApi.rotate(selected.gateway, { credentials: payload, mode });
      toast.success(t("gateways.rotate_ok"));
      setValues({});
      mutate();
      mutateCredentials();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setSaving(false);
    }
  };

  const onDelete = async (gateway) => {
    try {
      await gatewaysApi.remove(gateway);
      toast.success(t("gateways.delete_ok"));
      mutate();
      mutateCredentials();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  const onTest = async (gateway) => {
    try {
      const res = await gatewaysApi.test(gateway);
      const result = res.data?.data;
      if (result?.ok) toast.success(result.message || t("gateways.test_ok"));
      else toast.error(result?.message || t("common.error"));
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  const onCreateQr = async (event) => {
    event.preventDefault();
    try {
      const payload = {};
      if (qrAmount) payload.amount_minor = Number(qrAmount);
      if (qrInvoice) payload.invoice_id = Number(qrInvoice);
      const res = await gatewaysApi.upiQr(payload);
      setQr(res.data?.data || null);
      toast.success(t("gateways.upi_qr_created"));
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

  const credentialFor = (gateway) =>
    credentials.find((row) => row.gateway === gateway) || null;

  return (
    <Page>
      <div className="mb-6">
        <h3 className="text-2xl text-restro-text">{t("gateways.title")}</h3>
        <p className="text-sm text-gray-500">{t("gateways.subtitle")}</p>
      </div>

      <Card title={t("gateways.title")}>
        {gateways.length === 0 ? (
          <EmptyState label={t("gateways.empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm table-zebra w-full">
              <thead>
                <tr>
                  <th>{t("common.gateway")}</th>
                  <th>{t("common.country")}</th>
                  <th>{t("common.mode")}</th>
                  <th>{t("common.status")}</th>
                  <th>{t("common.currency")}</th>
                  <th>{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {gateways.map((gateway) => {
                  const row = credentialFor(gateway.gateway);
                  return (
                    <tr key={gateway.gateway}>
                      <td className="font-medium">{gateway.label}</td>
                      <td>{gateway.country}</td>
                      <td>
                        <ModeBadge mode={row ? row.mode : gateway.mode} />
                      </td>
                      <td>
                        {gateway.configured ? (
                          <span className="badge badge-sm badge-success">
                            {t("common.configured")}
                          </span>
                        ) : (
                          <span className="badge badge-sm badge-ghost">
                            {t("common.not_configured")}
                          </span>
                        )}
                      </td>
                      <td>{(gateway.currencies || []).join(", ")}</td>
                      <td className="flex flex-wrap gap-2">
                        <GhostButton type="button" onClick={() => openGateway(gateway)}>
                          {t("common.edit")}
                        </GhostButton>
                        {gateway.requires_credentials ? (
                          <>
                            <GhostButton type="button" onClick={() => onTest(gateway.gateway)}>
                              {t("common.test")}
                            </GhostButton>
                            <DangerButton type="button" onClick={() => onDelete(gateway.gateway)}>
                              <IconTrash size={16} />
                            </DangerButton>
                          </>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {selected ? (
        <Card
          title={selected.label}
          subtitle={t("gateways.subtitle")}
          actions={
            <GhostButton type="button" onClick={() => setSelected(null)}>
              {t("common.close")}
            </GhostButton>
          }
        >
          <form onSubmit={onSave} className="grid gap-4 md:grid-cols-3">
            {(selected.credential_fields || []).map((field) => (
              <Field key={field} label={field}>
                <input
                  className={inputClass}
                  type="text"
                  autoComplete="off"
                  value={values[field] || ""}
                  onChange={(e) =>
                    setValues((current) => ({ ...current, [field]: e.target.value }))
                  }
                />
              </Field>
            ))}

            <Field label={t("common.mode")}>
              <select
                className={inputClass}
                value={mode}
                onChange={(e) => setMode(e.target.value)}
              >
                <option value="sandbox">{t("common.sandbox")}</option>
                <option value="live">{t("common.live")}</option>
              </select>
            </Field>

            <div className="flex gap-2 md:col-span-3">
              <PrimaryButton type="submit" disabled={saving}>
                {saving ? t("common.loading") : t("common.save")}
              </PrimaryButton>
              <GhostButton type="button" onClick={onRotate} disabled={saving}>
                <IconRefresh size={16} /> {t("common.rotate")}
              </GhostButton>
            </div>
          </form>
        </Card>
      ) : null}

      <Card title={t("gateways.upi_qr_title")} subtitle={t("gateways.sandbox_notice")}>
        <form onSubmit={onCreateQr} className="flex flex-wrap items-end gap-3">
          <div className="min-w-[220px] flex-1">
            <Field label={t("gateways.upi_qr_invoice")}>
              <input
                className={inputClass}
                value={qrInvoice}
                onChange={(e) => setQrInvoice(e.target.value)}
              />
            </Field>
          </div>
          <div className="min-w-[220px] flex-1">
            <Field label={t("gateways.upi_qr_amount")}>
              <input
                className={inputClass}
                value={qrAmount}
                onChange={(e) => setQrAmount(e.target.value)}
              />
            </Field>
          </div>
          <PrimaryButton type="submit">{t("common.create")}</PrimaryButton>
        </form>

        {qr ? (
          <div className="mt-4 flex flex-wrap items-center gap-4">
            {qr.image_url ? (
              <img src={qr.image_url} alt={t("gateways.upi_qr_image")} className="h-40 w-40" />
            ) : null}
            <div className="text-sm text-restro-text">
              <p className="font-mono">{qr.qr_id}</p>
              <p className="text-gray-500">{qr.notice}</p>
            </div>
          </div>
        ) : null}
      </Card>
    </Page>
  );
}
