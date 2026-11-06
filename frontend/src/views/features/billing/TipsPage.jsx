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

export default function TipsPage() {
  const { t } = useTranslation("billing");

  const { data, error, isLoading, mutate } = useSWR(
    "/payments/tips/distributions",
    fetcher
  );

  const [businessDate, setBusinessDate] = useState("");
  const [poolTotal, setPoolTotal] = useState("");
  const [allocations, setAllocations] = useState([
    { username: "", weight: 1 },
  ]);
  const [busy, setBusy] = useState(false);

  const createDistribution = async (event) => {
    event.preventDefault();
    if (!businessDate || !poolTotal) {
      toast.error(t("common.required"));
      return;
    }
    setBusy(true);
    try {
      await paymentsApi.createDistribution({
        business_date: businessDate,
        pool_minor: Number(poolTotal),
        allocations: allocations.map((a) => ({
          username: a.username || null,
          employee_id: a.employee_id ? Number(a.employee_id) : 0,
          weight: Number(a.weight) || 1,
        })),
      });
      toast.success(t("tips.created"));
      setPoolTotal("");
      setAllocations([{ username: "", weight: 1 }]);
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
        <ErrorState label={t("tips.load_error")} onRetry={() => mutate()} />
      </Page>
    );
  }

  const distributions = data?.data || [];

  return (
    <Page>
      <div className="mb-6">
        <h3 className="text-2xl text-restro-text">{t("tips.title")}</h3>
        <p className="text-sm text-gray-500">{t("tips.subtitle")}</p>
      </div>

      <Card title={t("tips.create")}>
        <form onSubmit={createDistribution} className="grid gap-4 md:grid-cols-3">
          <Field label={t("tips.business_date")}>
            <input
              type="date"
              className={inputClass}
              value={businessDate}
              onChange={(e) => setBusinessDate(e.target.value)}
            />
          </Field>
          <Field label={t("tips.pool_total")} hint="Minor units (paise)">
            <input
              type="number"
              min="0"
              className={inputClass}
              value={poolTotal}
              onChange={(e) => setPoolTotal(e.target.value)}
            />
          </Field>

          <div className="md:col-span-3">
            <p className="mb-2 text-sm text-gray-500">{t("tips.allocations")}</p>
            {allocations.map((allocation, index) => (
              <div key={index} className="mb-2 flex gap-2">
                <input
                  className={inputClass}
                  placeholder={t("tips.employee")}
                  value={allocation.username}
                  onChange={(e) =>
                    setAllocations((current) =>
                      current.map((a, i) =>
                        i === index ? { ...a, username: e.target.value } : a
                      )
                    )
                  }
                />
                <input
                  type="number"
                  min="0"
                  step="0.1"
                  className={inputClass}
                  placeholder={t("tips.weight")}
                  value={allocation.weight}
                  onChange={(e) =>
                    setAllocations((current) =>
                      current.map((a, i) =>
                        i === index ? { ...a, weight: e.target.value } : a
                      )
                    )
                  }
                />
                <GhostButton
                  type="button"
                  onClick={() =>
                    setAllocations((current) => current.filter((_, i) => i !== index))
                  }
                >
                  {t("common.remove")}
                </GhostButton>
              </div>
            ))}
            <GhostButton
              type="button"
              onClick={() =>
                setAllocations((current) => [...current, { username: "", weight: 1 }])
              }
            >
              {t("common.add")}
            </GhostButton>
          </div>

          <div className="md:col-span-3">
            <PrimaryButton type="submit" disabled={busy}>
              {t("tips.create")}
            </PrimaryButton>
          </div>
        </form>
      </Card>

      <Card title={t("tips.distributions")}>
        {distributions.length === 0 ? (
          <EmptyState label={t("tips.distributions_empty")} />
        ) : (
          <div className="space-y-4">
            {distributions.map((distribution) => (
              <div
                key={distribution.id}
                className="rounded-xl border border-restro-border-green p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-medium">
                      {distribution.business_date} —{" "}
                      <span className="font-mono">
                        {Number(distribution.tip_pool_total || 0).toFixed(2)}
                      </span>
                    </p>
                    <p className="text-xs text-gray-500">
                      {t(`tips.status_${distribution.status}`)}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    {distribution.status === "draft" ? (
                      <GhostButton
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          act(
                            paymentsApi.approveDistribution,
                            distribution.id,
                            "tips.approved"
                          )
                        }
                      >
                        {t("tips.approve")}
                      </GhostButton>
                    ) : null}
                    {distribution.status === "approved" ? (
                      <PrimaryButton
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          act(paymentsApi.payDistribution, distribution.id, "tips.paid_done")
                        }
                      >
                        {t("tips.paid")}
                      </PrimaryButton>
                    ) : null}
                  </div>
                </div>

                {distribution.entries?.length ? (
                  <table className="table table-sm mt-2 w-full">
                    <thead>
                      <tr>
                        <th>{t("tips.employee")}</th>
                        <th>{t("tips.weight")}</th>
                        <th>{t("tips.amount")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {distribution.entries.map((entry) => (
                        <tr key={entry.id}>
                          <td>{entry.username || entry.employee_id}</td>
                          <td>{Number(entry.weight || 0).toFixed(2)}</td>
                          <td className="font-mono">
                            {Number(entry.amount || 0).toFixed(2)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </Card>
    </Page>
  );
}
