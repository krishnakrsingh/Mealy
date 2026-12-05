import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import useSWR from "swr";
import { toast } from "react-hot-toast";
import Page from "../../../components/Page";
import "../../../i18n/features/billing";
import { paymentsApi, errorMessage, fetcher } from "./api";
import {
  Card,
  EmptyState,
  ErrorState,
  Field,
  GhostButton,
  LoadingState,
  PrimaryButton,
  inputClass,
} from "./ui";

const MODES = ["amount", "equal", "item", "seat"];

export default function SplitBillPage() {
  const { t } = useTranslation("billing");

  const { data, error, isLoading, mutate } = useSWR("/payments/splits", fetcher);

  const [invoiceId, setInvoiceId] = useState("");
  const [mode, setMode] = useState("equal");
  const [shares, setShares] = useState([{ label: "", amount_minor: 0 }]);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);

  const onPreview = async (event) => {
    event.preventDefault();
    if (!invoiceId) {
      toast.error(t("common.required"));
      return;
    }
    setBusy(true);
    try {
      const res = await paymentsApi.previewSplit({
        invoice_id: Number(invoiceId),
        mode,
        total_minor: 0,
        allocations:
          mode === "amount"
            ? shares.map((s) => ({ label: s.label, amount_minor: Number(s.amount_minor) || 0 }))
            : shares.map((s) => ({ label: s.label })),
      });
      setPreview(res.data?.data || null);
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusy(false);
    }
  };

  const onSplit = async () => {
    if (!invoiceId) {
      toast.error(t("common.required"));
      return;
    }
    setBusy(true);
    try {
      const res = await paymentsApi.split({
        invoice_id: Number(invoiceId),
        mode,
        allocations:
          mode === "amount"
            ? shares.map((s) => ({ label: s.label, amount_minor: Number(s.amount_minor) || 0 }))
            : shares.map((s) => ({ label: s.label })),
      });
      toast.success(t("split_bill.created"));
      setPreview(null);
      setInvoiceId("");
      mutate();
      void res;
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusy(false);
    }
  };

  if (isLoading) return <Page><LoadingState label={t("common.loading")} /></Page>;
  if (error) {
    return (
      <Page>
        <ErrorState label={t("split_bill.load_error")} onRetry={() => mutate()} />
      </Page>
    );
  }

  const groups = data?.data || [];

  return (
    <Page>
      <div className="mb-6">
        <h3 className="text-2xl text-restro-text">{t("split_bill.title")}</h3>
        <p className="text-sm text-gray-500">{t("split_bill.subtitle")}</p>
      </div>

      <Card>
        <form onSubmit={onPreview} className="grid gap-4 md:grid-cols-3">
          <Field label={t("split_bill.invoice_id")}>
            <input
              type="number"
              min="1"
              className={inputClass}
              value={invoiceId}
              onChange={(e) => setInvoiceId(e.target.value)}
            />
          </Field>
          <Field label={t("split_bill.mode")}>
            <select className={inputClass} value={mode} onChange={(e) => setMode(e.target.value)}>
              {MODES.map((m) => (
                <option key={m} value={m}>
                  {t(`split_bill.mode_${m}`)}
                </option>
              ))}
            </select>
          </Field>

          <div className="md:col-span-3">
            <p className="mb-2 text-sm text-gray-500">{t("split_bill.shares")}</p>
            {shares.map((share, index) => (
              <div key={index} className="mb-2 flex gap-2">
                <input
                  className={inputClass}
                  placeholder={t("split_bill.share_label")}
                  value={share.label}
                  onChange={(e) =>
                    setShares((current) =>
                      current.map((s, i) => (i === index ? { ...s, label: e.target.value } : s))
                    )
                  }
                />
                {mode === "amount" ? (
                  <input
                    type="number"
                    min="0"
                    className={inputClass}
                    placeholder={t("split_bill.share_amount")}
                    value={share.amount_minor}
                    onChange={(e) =>
                      setShares((current) =>
                        current.map((s, i) =>
                          i === index ? { ...s, amount_minor: e.target.value } : s
                        )
                      )
                    }
                  />
                ) : null}
                <GhostButton
                  type="button"
                  onClick={() =>
                    setShares((current) => current.filter((_, i) => i !== index))
                  }
                >
                  {t("common.remove")}
                </GhostButton>
              </div>
            ))}
            <GhostButton
              type="button"
              onClick={() =>
                setShares((current) => [...current, { label: "", amount_minor: 0 }])
              }
            >
              {t("common.add")}
            </GhostButton>
          </div>

          <div className="flex gap-2 md:col-span-3">
            <PrimaryButton type="submit" disabled={busy}>
              {t("split_bill.preview")}
            </PrimaryButton>
          </div>
        </form>

        {preview ? (
          <div className="mt-4 rounded-xl border border-restro-border-green p-3">
            <p className="mb-2 text-sm text-gray-500">{t("split_bill.children")}</p>
            <table className="table table-sm w-full">
              <thead>
                <tr>
                  <th>{t("split_bill.share_label")}</th>
                  <th>{t("common.amount")}</th>
                </tr>
              </thead>
              <tbody>
                {(preview.children || []).map((child, index) => (
                  <tr key={index}>
                    <td>{child.label || child.key}</td>
                    <td className="font-mono">{child.amount_minor}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td className="font-semibold">{t("common.total")}</td>
                  <td className="font-mono font-semibold">{preview.total_minor}</td>
                </tr>
              </tfoot>
            </table>
            <div className="mt-3">
              <PrimaryButton type="button" onClick={onSplit} disabled={busy}>
                {t("split_bill.split")}
              </PrimaryButton>
            </div>
          </div>
        ) : null}
      </Card>

      <Card>
        {groups.length === 0 ? (
          <EmptyState label={t("split_bill.empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm table-zebra w-full">
              <thead>
                <tr>
                  <th>{t("split_bill.parent")}</th>
                  <th>{t("split_bill.mode")}</th>
                  <th>{t("common.total")}</th>
                  <th>{t("common.status")}</th>
                  <th>{t("common.created_at")}</th>
                </tr>
              </thead>
              <tbody>
                {groups.map((group) => (
                  <tr key={group.id}>
                    <td>{group.parent_invoice_id}</td>
                    <td>{group.mode}</td>
                    <td className="font-mono">{Number(group.total_amount || 0).toFixed(2)}</td>
                    <td>{group.status}</td>
                    <td>
                      {group.created_at ? new Date(group.created_at).toLocaleString() : "-"}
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
