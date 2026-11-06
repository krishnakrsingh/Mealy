import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import useSWR from "swr";
import { toast } from "react-hot-toast";
import Page from "../../../components/Page";
import "../../../i18n/features/billing";
import { dayCloseApi, errorMessage, fetcher } from "./api";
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

export default function DayClosePage() {
  const { t } = useTranslation("billing");

  const [businessDate, setBusinessDate] = useState("");
  const [actualCash, setActualCash] = useState("");
  const [varianceReason, setVarianceReason] = useState("");
  const [busy, setBusy] = useState(false);

  const query = businessDate ? `?business_date=${businessDate}` : "";
  const { data, error, isLoading, mutate } = useSWR(`/day-close${query}`, fetcher);

  const closeDay = async () => {
    setBusy(true);
    try {
      await dayCloseApi.close({
        business_date: businessDate || null,
        actual_cash: actualCash === "" ? null : Number(actualCash),
        variance_reason: varianceReason || null,
      });
      toast.success(t("day_close.closed"));
      setActualCash("");
      setVarianceReason("");
      mutate();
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
        <ErrorState label={t("day_close.load_error")} onRetry={() => mutate()} />
      </Page>
    );
  }

  const summary = data?.data?.summary || null;
  const status = data?.data?.status || null;

  return (
    <Page>
      <div className="mb-6">
        <h3 className="text-2xl text-restro-text">{t("day_close.title")}</h3>
        <p className="text-sm text-gray-500">{t("day_close.subtitle")}</p>
      </div>

      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[220px] flex-1">
            <Field label={t("day_close.business_date")}>
              <input
                type="date"
                className={inputClass}
                value={businessDate}
                onChange={(e) => setBusinessDate(e.target.value)}
              />
            </Field>
          </div>
          <GhostButton type="button" onClick={() => mutate()}>
            {t("day_close.preview")}
          </GhostButton>
        </div>

        {status ? (
          <p className="mt-3 text-sm text-gray-500">
            {t("common.status")}:{" "}
            {status.status === "closed"
              ? t("day_close.status_closed")
              : t("day_close.status_open")}
          </p>
        ) : null}
      </Card>

      {!summary || summary.invoices?.count === 0 ? (
        <Card>
          <EmptyState label={t("day_close.empty")} />
        </Card>
      ) : (
        <>
          <Card title={t("day_close.preview")}>
            <div className="grid gap-4 md:grid-cols-4">
              <Stat label={t("day_close.invoices")} value={summary.invoices.count} />
              <Stat label={t("day_close.orders")} value={summary.orders.count} />
              <Stat
                label={t("day_close.gross_sales")}
                value={Number(summary.invoices.gross_total || 0).toFixed(2)}
              />
              <Stat
                label={t("day_close.discounts")}
                value={Number(summary.discounts.total || 0).toFixed(2)}
              />
              <Stat
                label={t("day_close.tax")}
                value={Number(summary.invoices.tax_total || 0).toFixed(2)}
              />
              <Stat
                label={t("day_close.tips")}
                value={Number(summary.invoices.tip_total || 0).toFixed(2)}
              />
              <Stat
                label={t("day_close.refunds")}
                value={Number(summary.refunds.total || 0).toFixed(2)}
              />
              <Stat
                label={t("day_close.credits")}
                value={Number(summary.credits.total || 0).toFixed(2)}
              />
            </div>
          </Card>

          <Card title={t("day_close.payment_mix")}>
            <div className="overflow-x-auto">
              <table className="table table-sm w-full">
                <thead>
                  <tr>
                    <th>{t("common.method")}</th>
                    <th>{t("common.payment")}</th>
                    <th>{t("common.total")}</th>
                    <th>{t("day_close.tips")}</th>
                  </tr>
                </thead>
                <tbody>
                  {(summary.payment_mix || []).map((row, index) => (
                    <tr key={`${row.method_type}-${row.gateway}-${index}`}>
                      <td>{row.method_type}</td>
                      <td>{row.gateway || "-"}</td>
                      <td>{Number(row.total_amount || 0).toFixed(2)}</td>
                      <td>{Number(row.total_tip || 0).toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card title={t("day_close.close_day")}>
            <div className="grid gap-3 md:grid-cols-3">
              <Field label={t("day_close.actual_cash")}>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  className={inputClass}
                  value={actualCash}
                  onChange={(e) => setActualCash(e.target.value)}
                />
              </Field>
              <Field label={t("day_close.variance_reason")}>
                <input
                  className={inputClass}
                  value={varianceReason}
                  onChange={(e) => setVarianceReason(e.target.value)}
                />
              </Field>
              <div className="flex items-end">
                <PrimaryButton
                  type="button"
                  onClick={closeDay}
                  disabled={busy || status?.status === "closed"}
                >
                  {t("day_close.close_day")}
                </PrimaryButton>
              </div>
            </div>
          </Card>
        </>
      )}
    </Page>
  );
}

function Stat({ label, value }) {
  return (
    <div className="rounded-xl border border-restro-border-green p-3">
      <p className="text-xs text-gray-500">{label}</p>
      <p className="font-mono text-lg">{value}</p>
    </div>
  );
}
