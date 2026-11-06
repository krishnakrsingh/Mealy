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

const STATUS_KEYS = {
  requested: "refunds.status_requested",
  approved: "refunds.status_approved",
  rejected: "refunds.status_rejected",
  processing: "refunds.status_processing",
  completed: "refunds.status_completed",
  failed: "refunds.status_failed",
};

export default function RefundsPage() {
  const { t } = useTranslation("billing");

  const { data, error, isLoading, mutate } = useSWR("/payments/refunds", fetcher);

  const [paymentId, setPaymentId] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const requestRefund = async (event) => {
    event.preventDefault();
    if (!paymentId) {
      toast.error(t("common.required"));
      return;
    }
    setBusy(true);
    try {
      await paymentsApi.requestRefund(Number(paymentId), {
        amount_minor: amount === "" ? null : Number(amount),
        reason: reason || null,
      });
      toast.success(t("refunds.requested"));
      setPaymentId("");
      setAmount("");
      setReason("");
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusy(false);
    }
  };

  const act = async (action, id, successKey) => {
    setBusy(true);
    try {
      await action(id);
      toast.success(t(successKey));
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
        <ErrorState label={t("refunds.load_error")} onRetry={() => mutate()} />
      </Page>
    );
  }

  const refunds = data?.data || [];

  return (
    <Page>
      <div className="mb-6">
        <h3 className="text-2xl text-restro-text">{t("refunds.title")}</h3>
        <p className="text-sm text-gray-500">{t("refunds.subtitle")}</p>
      </div>

      <Card title={t("refunds.request")}>
        <form onSubmit={requestRefund} className="grid gap-4 md:grid-cols-3">
          <Field label={t("refunds.payment_id")}>
            <input
              type="number"
              min="1"
              className={inputClass}
              value={paymentId}
              onChange={(e) => setPaymentId(e.target.value)}
            />
          </Field>
          <Field label={t("refunds.amount")} hint="Minor units (paise)">
            <input
              type="number"
              min="0"
              className={inputClass}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </Field>
          <Field label={t("common.reason")}>
            <input
              className={inputClass}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={t("refunds.reason_placeholder")}
            />
          </Field>
          <div className="md:col-span-3">
            <PrimaryButton type="submit" disabled={busy}>
              {t("refunds.request")}
            </PrimaryButton>
          </div>
        </form>
      </Card>

      <Card>
        {refunds.length === 0 ? (
          <EmptyState label={t("refunds.empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm table-zebra w-full">
              <thead>
                <tr>
                  <th>#</th>
                  <th>{t("common.payment")}</th>
                  <th>{t("common.amount")}</th>
                  <th>{t("common.status")}</th>
                  <th>{t("common.reason")}</th>
                  <th>{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {refunds.map((refund) => (
                  <tr key={refund.id}>
                    <td>{refund.id}</td>
                    <td>{refund.payment_id}</td>
                    <td className="font-mono">{Number(refund.amount || 0).toFixed(2)}</td>
                    <td>{t(STATUS_KEYS[refund.status] || refund.status)}</td>
                    <td>{refund.reason || "-"}</td>
                    <td className="flex gap-2">
                      {refund.status === "requested" ? (
                        <>
                          <GhostButton
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              act(
                                paymentsApi.approveRefund,
                                refund.id,
                                "refunds.approved"
                              )
                            }
                          >
                            {t("refunds.approve")}
                          </GhostButton>
                          <GhostButton
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              act(
                                (id) => paymentsApi.rejectRefund(id, { reason }),
                                refund.id,
                                "refunds.rejected"
                              )
                            }
                          >
                            {t("refunds.reject")}
                          </GhostButton>
                        </>
                      ) : null}
                      {refund.status === "approved" ? (
                        <PrimaryButton
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            act(
                              paymentsApi.completeRefund,
                              refund.id,
                              "refunds.completed"
                            )
                          }
                        >
                          {t("refunds.complete")}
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
    </Page>
  );
}
