import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import useSWR from "swr";
import { toast } from "react-hot-toast";
import Page from "../../../components/Page";
import "../../../i18n/features/billing";
import { cashSessionApi, errorMessage, fetcher } from "./api";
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

export default function CashSessionPage() {
  const { t } = useTranslation("billing");

  const { data: current, error, isLoading, mutate: mutateCurrent } = useSWR(
    "/cash-sessions/open",
    fetcher
  );
  const { data: sessions, mutate: mutateSessions } = useSWR("/cash-sessions", fetcher);

  const [openingFloat, setOpeningFloat] = useState("");
  const [methodTitle, setMethodTitle] = useState("");
  const [methodAmount, setMethodAmount] = useState("");
  const [balances, setBalances] = useState([]);
  const [actualAmount, setActualAmount] = useState("");
  const [varianceReason, setVarianceReason] = useState("");
  const [movement, setMovement] = useState({ movement_type: "in", amount: "", reason: "" });
  const [busy, setBusy] = useState(false);

  const openSession = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      await cashSessionApi.open({
        opening_float: Number(openingFloat) || 0,
        balances: balances.map((b) => ({
          method_title: b.method_title,
          opening_amount: Number(b.opening_amount) || 0,
        })),
      });
      toast.success(t("cash_session.opened"));
      setOpeningFloat("");
      setBalances([]);
      mutateCurrent();
      mutateSessions();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusy(false);
    }
  };

  const closeSession = async (event) => {
    event.preventDefault();
    if (!current?.data?.id) return;
    setBusy(true);
    try {
      await cashSessionApi.close(current.data.id, {
        actual_amount: actualAmount === "" ? null : Number(actualAmount),
        variance_reason: varianceReason || null,
      });
      toast.success(t("cash_session.closed"));
      setActualAmount("");
      setVarianceReason("");
      mutateCurrent();
      mutateSessions();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusy(false);
    }
  };

  const addMovement = async (event) => {
    event.preventDefault();
    if (!current?.data?.id) return;
    setBusy(true);
    try {
      await cashSessionApi.movement(current.data.id, {
        movement_type: movement.movement_type,
        amount: Number(movement.amount) || 0,
        reason: movement.reason || null,
      });
      toast.success(t("cash_session.movement_added"));
      setMovement({ movement_type: "in", amount: "", reason: "" });
      mutateCurrent();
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
        <ErrorState
          label={t("cash_session.load_error")}
          onRetry={() => mutateCurrent()}
        />
      </Page>
    );
  }

  const session = current?.data || null;
  const history = sessions?.data || [];

  return (
    <Page>
      <div className="mb-6">
        <h3 className="text-2xl text-restro-text">{t("cash_session.title")}</h3>
        <p className="text-sm text-gray-500">{t("cash_session.subtitle")}</p>
      </div>

      {!session ? (
        <Card title={t("cash_session.open")}>
          <form onSubmit={openSession} className="grid gap-4 md:grid-cols-2">
            <Field label={t("cash_session.opening_float")}>
              <input
                type="number"
                min="0"
                step="0.01"
                className={inputClass}
                value={openingFloat}
                onChange={(e) => setOpeningFloat(e.target.value)}
              />
            </Field>

            <div className="md:col-span-2">
              <p className="mb-2 text-sm text-gray-500">{t("cash_session.balances")}</p>
              {balances.map((balance, index) => (
                <div key={index} className="mb-2 flex gap-2">
                  <input
                    className={inputClass}
                    placeholder={t("cash_session.method_title")}
                    value={balance.method_title}
                    onChange={(e) =>
                      setBalances((current2) =>
                        current2.map((b, i) =>
                          i === index ? { ...b, method_title: e.target.value } : b
                        )
                      )
                    }
                  />
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    className={inputClass}
                    placeholder={t("cash_session.opening_amount")}
                    value={balance.opening_amount}
                    onChange={(e) =>
                      setBalances((current2) =>
                        current2.map((b, i) =>
                          i === index ? { ...b, opening_amount: e.target.value } : b
                        )
                      )
                    }
                  />
                  <GhostButton
                    type="button"
                    onClick={() =>
                      setBalances((current2) => current2.filter((_, i) => i !== index))
                    }
                  >
                    {t("common.remove")}
                  </GhostButton>
                </div>
              ))}
              <GhostButton
                type="button"
                onClick={() =>
                  setBalances((current2) => [
                    ...current2,
                    { method_title: "", opening_amount: "" },
                  ])
                }
              >
                {t("common.add")}
              </GhostButton>
            </div>

            <div className="md:col-span-2">
              <PrimaryButton type="submit" disabled={busy}>
                {t("cash_session.open")}
              </PrimaryButton>
            </div>
          </form>
        </Card>
      ) : (
        <>
          <Card title={`${t("cash_session.title")} #${session.id}`}>
            <div className="grid gap-4 md:grid-cols-4">
              <div>
                <p className="text-xs text-gray-500">{t("common.opening")}</p>
                <p className="font-mono">{Number(session.opening_float || 0).toFixed(2)}</p>
              </div>
              <div>
                <p className="text-xs text-gray-500">{t("common.expected")}</p>
                <p className="font-mono">
                  {Number(session.expected_amount || 0).toFixed(2)}
                </p>
              </div>
              <div>
                <p className="text-xs text-gray-500">{t("common.actual")}</p>
                <p className="font-mono">
                  {session.actual_amount === null || session.actual_amount === undefined
                    ? "-"
                    : Number(session.actual_amount).toFixed(2)}
                </p>
              </div>
              <div>
                <p className="text-xs text-gray-500">{t("common.variance")}</p>
                <p className="font-mono">
                  {session.variance_amount === null || session.variance_amount === undefined
                    ? "-"
                    : Number(session.variance_amount).toFixed(2)}
                </p>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap gap-2">
              {session.balances?.length ? (
                session.balances.map((balance) => (
                  <span key={balance.id} className="badge badge-outline">
                    {balance.method_title || `#${balance.payment_method_id}`}:{" "}
                    {Number(balance.expected_amount || 0).toFixed(2)}
                  </span>
                ))
              ) : null}
            </div>

            <form onSubmit={addMovement} className="mt-4 grid gap-3 md:grid-cols-4">
              <Field label={t("common.type")}>
                <select
                  className={inputClass}
                  value={movement.movement_type}
                  onChange={(e) =>
                    setMovement((c) => ({ ...c, movement_type: e.target.value }))
                  }
                >
                  <option value="in">{t("cash_session.cash_in")}</option>
                  <option value="out">{t("cash_session.cash_out")}</option>
                </select>
              </Field>
              <Field label={t("cash_session.movement_amount")}>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  className={inputClass}
                  value={movement.amount}
                  onChange={(e) => setMovement((c) => ({ ...c, amount: e.target.value }))}
                />
              </Field>
              <Field label={t("cash_session.movement_reason")}>
                <input
                  className={inputClass}
                  value={movement.reason}
                  onChange={(e) => setMovement((c) => ({ ...c, reason: e.target.value }))}
                />
              </Field>
              <div className="flex items-end">
                <PrimaryButton type="submit" disabled={busy}>
                  {t("common.add")}
                </PrimaryButton>
              </div>
            </form>

            <form onSubmit={closeSession} className="mt-6 grid gap-3 md:grid-cols-3">
              <Field label={t("cash_session.actual_amount")}>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  className={inputClass}
                  value={actualAmount}
                  onChange={(e) => setActualAmount(e.target.value)}
                />
              </Field>
              <Field label={t("cash_session.variance_reason")}>
                <input
                  className={inputClass}
                  value={varianceReason}
                  onChange={(e) => setVarianceReason(e.target.value)}
                />
              </Field>
              <div className="flex items-end">
                <PrimaryButton type="submit" disabled={busy}>
                  {t("cash_session.close")}
                </PrimaryButton>
              </div>
            </form>
          </Card>
        </>
      )}

      <Card>
        {history.length === 0 ? (
          <EmptyState label={t("cash_session.empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm table-zebra w-full">
              <thead>
                <tr>
                  <th>#</th>
                  <th>{t("common.name")}</th>
                  <th>{t("common.opening")}</th>
                  <th>{t("common.expected")}</th>
                  <th>{t("common.actual")}</th>
                  <th>{t("common.variance")}</th>
                  <th>{t("common.status")}</th>
                </tr>
              </thead>
              <tbody>
                {history.map((row) => (
                  <tr key={row.id}>
                    <td>{row.id}</td>
                    <td>{row.username}</td>
                    <td>{Number(row.opening_float || 0).toFixed(2)}</td>
                    <td>
                      {row.expected_amount === null ? "-" : Number(row.expected_amount).toFixed(2)}
                    </td>
                    <td>
                      {row.actual_amount === null ? "-" : Number(row.actual_amount).toFixed(2)}
                    </td>
                    <td>
                      {row.variance_amount === null
                        ? "-"
                        : Number(row.variance_amount).toFixed(2)}
                    </td>
                    <td>{row.status}</td>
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
