import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import useSWR from "swr";
import { toast } from "react-hot-toast";
import Page from "../../../components/Page";
import "../../../i18n/features/billing";
import { fetcher, formatMinor, errorMessage } from "./api";
import ApiClient from "../../../helpers/ApiClient";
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

const statusBadge = (status) => {
  const map = {
    active: "badge-success",
    partially_redeemed: "badge-warning",
    redeemed: "badge-info",
    lapsed: "badge-ghost",
    cancelled: "badge-error",
  };
  return `badge badge-sm ${map[status] || "badge-ghost"}`;
};

export default function CoversPage() {
  const { t } = useTranslation("billing");

  /* sell form */
  const [amount, setAmount] = useState("500");
  const [guests, setGuests] = useState("1");
  const [guestName, setGuestName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const [methodType, setMethodType] = useState("cash");
  const [busySell, setBusySell] = useState(false);

  /* redeem form */
  const [code, setCode] = useState("");
  const [invoiceId, setInvoiceId] = useState("");
  const [orderId, setOrderId] = useState("");
  const [dueAmount, setDueAmount] = useState("0");
  const [busyRedeem, setBusyRedeem] = useState(false);

  /* takings filter */
  const [takingsDate, setTakingsDate] = useState("");
  const takingsQuery = takingsDate ? `?business_date=${takingsDate}` : "";
  const { data: covers, error, isLoading, mutate } = useSWR(`/covers`, fetcher);
  const { data: takings, error: takingsError } = useSWR(`/covers/takings${takingsQuery}`, fetcher);

  const rows = Array.isArray(covers?.data) ? covers.data : [];

  const sell = async () => {
    setBusySell(true);
    try {
      await ApiClient.post("/covers/sell", {
        amount_minor: Math.round(Number(amount || 0) * 100),
        guests: Number(guests || 1),
        guest_name: guestName || null,
        guest_phone: guestPhone || null,
        method_type: methodType,
      });
      toast.success(t("common.success"));
      setGuestName("");
      setGuestPhone("");
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusySell(false);
    }
  };

  const redeem = async () => {
    setBusyRedeem(true);
    try {
      const { data: result } = await ApiClient.post("/covers/redeem", {
        code: (code || "").trim().toUpperCase(),
        invoice_id: invoiceId ? Number(invoiceId) : null,
        order_id: orderId ? Number(orderId) : null,
        due_minor: Math.round(Number(dueAmount || 0) * 100),
      });
      toast.success(
        t("covers.redeemed", {
          amount: formatMinor(result?.data?.applied_minor || 0),
          code: result?.data?.cover?.code || code,
        })
      );
      setCode("");
      setInvoiceId("");
      setOrderId("");
      setDueAmount("0");
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusyRedeem(false);
    }
  };

  if (isLoading) return <Page><LoadingState label={t("common.loading")} /></Page>;
  if (error) {
    return (
      <Page>
        <ErrorState label={t("covers.load_error")} onRetry={() => mutate()} />
      </Page>
    );
  }

  const summary = takings?.data || null;

  return (
    <Page>
      <div className="mb-6">
        <h3 className="text-2xl text-restro-text">{t("covers.title")}</h3>
        <p className="text-sm text-gray-500">{t("covers.subtitle")}</p>
      </div>

      <Card title={t("covers.takings")} subtitle={t("covers.business_date")}>
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <Field label={t("covers.business_date")}>
            <input
              type="date"
              className={inputClass}
              value={takingsDate}
              onChange={(e) => setTakingsDate(e.target.value)}
            />
          </Field>
          <GhostButton type="button" onClick={() => mutate()}>
            {t("common.refresh")}
          </GhostButton>
        </div>
        {takingsError || !summary ? (
          <EmptyState label={t("covers.empty")} />
        ) : (
          <div className="grid gap-4 md:grid-cols-6">
            <Stat label={t("covers.takings_covers")} value={summary.covers_sold} />
            <Stat label={t("covers.takings_guests")} value={summary.guests} />
            <Stat label={t("covers.takings_sold")} value={formatMinor(Math.round(Number(summary.sold_amount || 0) * 100))} />
            <Stat label={t("covers.takings_redeemed")} value={formatMinor(Math.round(Number(summary.redeemed_amount || 0) * 100))} />
            <Stat label={t("covers.takings_outstanding")} value={formatMinor(Math.round(Number(summary.outstanding_amount || 0) * 100))} />
            <Stat label={t("covers.takings_lapsed")} value={formatMinor(Math.round(Number(summary.forfeited_amount || 0) * 100))} />
          </div>
        )}
      </Card>

      <Card title={t("covers.sell")}>
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t("covers.amount")}>
            <input
              type="number"
              min="1"
              step="0.01"
              className={inputClass}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </Field>
          <Field label={t("covers.guests")}>
            <input
              type="number"
              min="1"
              className={inputClass}
              value={guests}
              onChange={(e) => setGuests(e.target.value)}
            />
          </Field>
          <Field label={t("covers.guest_name")}>
            <input className={inputClass} value={guestName} onChange={(e) => setGuestName(e.target.value)} />
          </Field>
          <Field label={t("covers.guest_phone")}>
            <input className={inputClass} value={guestPhone} onChange={(e) => setGuestPhone(e.target.value)} />
          </Field>
          <Field label={t("covers.method_type")}>
            <select className={inputClass} value={methodType} onChange={(e) => setMethodType(e.target.value)}>
              <option value="cash">Cash</option>
              <option value="upi">UPI</option>
              <option value="card">Card</option>
            </select>
          </Field>
          <PrimaryButton type="button" disabled={busySell} onClick={sell}>
            {t("covers.sell")}
          </PrimaryButton>
        </div>
      </Card>

      <Card title={t("covers.redeem")}>
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t("covers.redeem_code")}>
            <input
              className={`${inputClass} uppercase`}
              placeholder="CV-XXXXXX"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </Field>
          <Field label={t("covers.invoice_id")}>
            <input className={inputClass} value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)} />
          </Field>
          <Field label={t("covers.order_id")}>
            <input className={inputClass} value={orderId} onChange={(e) => setOrderId(e.target.value)} />
          </Field>
          <Field label={t("covers.due_amount")} hint={t("covers.due_amount")}>
            <input
              type="number"
              min="0"
              step="0.01"
              className={inputClass}
              value={dueAmount}
              onChange={(e) => setDueAmount(e.target.value)}
            />
          </Field>
          <PrimaryButton type="button" disabled={busyRedeem || !code} onClick={redeem}>
            {t("covers.redeem")}
          </PrimaryButton>
        </div>
      </Card>

      <Card>
        {rows.length === 0 ? (
          <EmptyState label={t("covers.empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm w-full">
              <thead>
                <tr>
                  <th>{t("covers.redeem_code")}</th>
                  <th>{t("covers.amount")}</th>
                  <th>{t("covers.remaining")}</th>
                  <th>{t("covers.guests")}</th>
                  <th>{t("covers.business_date")}</th>
                  <th>{t("covers.method_type")}</th>
                  <th>{t("covers.sold_by")}</th>
                  <th>{t("common.status")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td className="font-mono">{row.code}</td>
                    <td>{Number(row.amount || 0).toFixed(2)}</td>
                    <td>{Number(row.remaining || 0).toFixed(2)}</td>
                    <td>{row.guests}</td>
                    <td>{String(row.business_date || "").slice(0, 10)}</td>
                    <td>{row.method_type}</td>
                    <td>{row.sold_by}</td>
                    <td>
                      <span className={statusBadge(row.status)}>{row.status}</span>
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

function Stat({ label, value }) {
  return (
    <div className="rounded-xl border border-restro-border-green p-3">
      <p className="text-xs text-gray-500">{label}</p>
      <p className="text-lg font-semibold text-restro-text">{value}</p>
    </div>
  );
}
