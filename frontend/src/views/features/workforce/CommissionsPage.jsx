import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import useSWR from "swr";
import { toast } from "react-hot-toast";
import Page from "../../../components/Page";
import "../../../i18n/features/workforce";
import { fetcher, formatMinor, errorMessage } from "./api";
import ApiClient from "../../../helpers/ApiClient";
import {
  Card,
  EmptyState,
  ErrorState,
  Field,
  LoadingState,
  PrimaryButton,
  GhostButton,
  inputClass,
} from "./ui";

const today = () => new Date().toISOString().slice(0, 10);

/** Commissions (4.14): rates, period calculation, payouts, report. */
export default function CommissionsPage() {
  const { t } = useTranslation("workforce");

  /* rate form */
  const [rateType, setRateType] = useState("percent");
  const [rateValue, setRateValue] = useState("10");
  const [rateUsername, setRateUsername] = useState("");
  const [rateEmployeeId, setRateEmployeeId] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState(today());
  const [busyRate, setBusyRate] = useState(false);

  /* period */
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(today());
  const [busyCalc, setBusyCalc] = useState(false);
  const [busyPayout, setBusyPayout] = useState(false);

  const { data, error, isLoading, mutate } = useSWR(`/commissions/rates`, fetcher);
  const { data: payouts, error: payoutsError, mutate: mutatePayouts } = useSWR(`/commissions/payouts`, fetcher);
  const { data: report, mutate: mutateReport } = useSWR(
    `/commissions/report?from=${from}&to=${to}`,
    fetcher
  );

  const rates = Array.isArray(data?.data) ? data.data : [];
  const payoutRows = Array.isArray(payouts?.data) ? payouts.data : [];
  const reportRows = Array.isArray(report?.data?.rows) ? report.data.rows : [];

  const createRate = async () => {
    setBusyRate(true);
    try {
      await ApiClient.post("/commissions/rates", {
        rate_type: rateType,
        rate_value: Number(rateValue || 0),
        username: rateUsername ? rateUsername.trim() : null,
        employee_id: rateEmployeeId ? Number(rateEmployeeId) : null,
        effective_from: effectiveFrom || today(),
      });
      toast.success(t("commissions.rate_created"));
      setRateUsername("");
      setRateEmployeeId("");
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusyRate(false);
    }
  };

  const calculate = async () => {
    setBusyCalc(true);
    try {
      const { data: result } = await ApiClient.post("/commissions/calculate", { from, to });
      toast.success(
        t("commissions.calculated", {
          count: result?.data?.entry_count ?? (result?.data?.entries || []).length,
          amount: formatMinor(result?.data?.total_minor ?? 0),
        })
      );
      mutate();
      mutatePayouts();
      mutateReport();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusyCalc(false);
    }
  };

  const createPayout = async () => {
    setBusyPayout(true);
    try {
      await ApiClient.post("/commissions/payouts", { from, to });
      toast.success(t("commissions.payout_created"));
      mutatePayouts();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusyPayout(false);
    }
  };

  const approvePayout = async (id) => {
    try {
      await ApiClient.post(`/commissions/payouts/${id}/approve`);
      toast.success(t("commissions.approved"));
      mutatePayouts();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  const payPayout = async (payout) => {
    try {
      await ApiClient.post(`/commissions/payouts/${payout.id}/pay`, {
        payment_reference: payout.id ? `PO-${payout.id}` : null,
      });
      toast.success(t("commissions.paid"));
      mutatePayouts();
      mutateReport();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  if (isLoading) return <Page><LoadingState label={t("common.loading")} /></Page>;
  if (error) {
    return (
      <Page>
        <ErrorState label={t("commissions.load_error")} onRetry={() => mutate()} />
      </Page>
    );
  }

  return (
    <Page>
      <div className="mb-6">
        <h3 className="text-2xl text-restro-text">{t("commissions.title")}</h3>
        <p className="text-sm text-gray-500">{t("commissions.subtitle")}</p>
      </div>

      <Card title={t("commissions.rate_created") ? t("commissions.rates") : t("commissions.rates")}>
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <Field label={t("commissions.username")}>
            <input className={inputClass} value={rateUsername} onChange={(e) => setRateUsername(e.target.value)} />
          </Field>
          <Field label={t("commissions.employee_id")}>
            <input
              type="number"
              min="1"
              className={inputClass}
              value={rateEmployeeId}
              onChange={(e) => setRateEmployeeId(e.target.value)}
            />
          </Field>
          <Field label={t("commissions.rate_type")}>
            <select className={inputClass} value={rateType} onChange={(e) => setRateType(e.target.value)}>
              <option value="percent">{t("commissions.rate_percent")}</option>
              <option value="flat">{t("commissions.rate_flat")}</option>
            </select>
          </Field>
          <Field label={t("commissions.rate_value")}>
            <input
              type="number"
              min="0"
              step="0.01"
              className={inputClass}
              value={rateValue}
              onChange={(e) => setRateValue(e.target.value)}
            />
          </Field>
          <Field label={t("commissions.effective_from")}>
            <input
              type="date"
              className={inputClass}
              value={effectiveFrom}
              onChange={(e) => setEffectiveFrom(e.target.value)}
            />
          </Field>
          <PrimaryButton type="button" disabled={busyRate} onClick={createRate}>
            {t("common.add")}
          </PrimaryButton>
        </div>

        {rates.length === 0 ? (
          <EmptyState label={t("commissions.rates_empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm w-full">
              <thead>
                <tr>
                  <th>{t("commissions.username")}</th>
                  <th>{t("commissions.employee_id")}</th>
                  <th>{t("common.type")}</th>
                  <th>{t("commissions.rate_value")}</th>
                  <th>{t("commissions.effective_from")}</th>
                  <th>{t("commissions.is_active")}</th>
                </tr>
              </thead>
              <tbody>
                {rates.map((rate) => (
                  <tr key={rate.id}>
                    <td>{rate.username || "-"}</td>
                    <td>{rate.employee_id || "-"}</td>
                    <td>{rate.rate_type}</td>
                    <td>
                      {rate.rate_type === "percent" ? `${Number(rate.rate_value)}%` : Number(rate.rate_value).toFixed(2)}
                    </td>
                    <td>{String(rate.effective_from || "").slice(0, 10)}</td>
                    <td>
                      <span className={`badge badge-sm ${Number(rate.is_active) === 1 ? "badge-success" : "badge-ghost"}`}>
                        {Number(rate.is_active) === 1 ? t("common.active") : t("common.inactive")}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title={t("commissions.calculate_title")}>
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t("commissions.from")}>
            <input type="date" className={inputClass} value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label={t("commissions.to")}>
            <input type="date" className={inputClass} value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
          <PrimaryButton type="button" disabled={busyCalc} onClick={calculate}>
            {t("commissions.calculate")}
          </PrimaryButton>
          <GhostButton type="button" disabled={busyPayout} onClick={createPayout}>
            {t("commissions.create_payout")}
          </GhostButton>
        </div>
      </Card>

      <Card title={t("commissions.payouts")}>
        {payoutsError ? null : payoutRows.length === 0 ? (
          <EmptyState label={t("commissions.payouts_empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm w-full">
              <thead>
                <tr>
                  <th>#</th>
                  <th>{t("commissions.period_from")}</th>
                  <th>{t("commissions.period_to")}</th>
                  <th>{t("commissions.commission_amount")}</th>
                  <th>{t("common.status")}</th>
                  <th>{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {payoutRows.map((payout) => (
                  <tr key={payout.id}>
                    <td>{payout.id}</td>
                    <td>{String(payout.period_from || "").slice(0, 10)}</td>
                    <td>{String(payout.period_to || "").slice(0, 10)}</td>
                    <td>{formatMinor(Math.round(Number(payout.total_amount || 0) * 100))}</td>
                    <td>
                      <span className="badge badge-sm badge-ghost">{payout.status}</span>
                    </td>
                    <td>
                      {payout.status === "draft" ? (
                        <GhostButton type="button" onClick={() => approvePayout(payout.id)}>
                          {t("commissions.approve")}
                        </GhostButton>
                      ) : null}
                      {payout.status === "approved" ? (
                        <PrimaryButton type="button" onClick={() => payPayout(payout)}>
                          {t("commissions.pay")}
                        </PrimaryButton>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title={t("commissions.report")}>
        {reportRows.length === 0 ? (
          <EmptyState label={t("commissions.report_empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm w-full">
              <thead>
                <tr>
                  <th>{t("commissions.username")}</th>
                  <th>{t("commissions.entry_count")}</th>
                  <th>{t("commissions.base_amount")}</th>
                  <th>{t("commissions.commission_amount")}</th>
                </tr>
              </thead>
              <tbody>
                {reportRows.map((row, index) => (
                  <tr key={`${row.username}-${row.employee_id}-${index}`}>
                    <td>{row.username || row.employee_id}</td>
                    <td>{row.entry_count}</td>
                    <td>{Number(row.base_amount || 0).toFixed(2)}</td>
                    <td>{formatMinor(Math.round(Number(row.commission_amount || 0) * 100))}</td>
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
