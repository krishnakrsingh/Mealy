import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import useSWR from "swr";
import { toast } from "react-hot-toast";
import Page from "../../../components/Page";
import "../../../i18n/features/billing";
import { shiftApi, errorMessage, fetcher } from "./api";
import {
  Card,
  EmptyState,
  ErrorState,
  Field,
  LoadingState,
  PrimaryButton,
  inputClass,
} from "./ui";

export default function ShiftPage() {
  const { t } = useTranslation("billing");

  const { data: current, error, isLoading, mutate: mutateCurrent } = useSWR(
    "/shifts/open",
    fetcher
  );
  const { data: shifts, mutate: mutateShifts } = useSWR("/shifts", fetcher);

  const [openingFloat, setOpeningFloat] = useState("");
  const [notes, setNotes] = useState("");
  const [actualCash, setActualCash] = useState("");
  const [varianceReason, setVarianceReason] = useState("");
  const [busy, setBusy] = useState(false);

  const openShift = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      await shiftApi.open({
        opening_float: Number(openingFloat) || 0,
        notes: notes || null,
      });
      toast.success(t("shift.opened"));
      setOpeningFloat("");
      setNotes("");
      mutateCurrent();
      mutateShifts();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusy(false);
    }
  };

  const closeShift = async (event) => {
    event.preventDefault();
    if (!current?.data?.id) return;
    setBusy(true);
    try {
      await shiftApi.close(current.data.id, {
        actual_cash: actualCash === "" ? null : Number(actualCash),
        variance_reason: varianceReason || null,
      });
      toast.success(t("shift.closed"));
      setActualCash("");
      setVarianceReason("");
      mutateCurrent();
      mutateShifts();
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
        <ErrorState label={t("shift.load_error")} onRetry={() => mutateShifts()} />
      </Page>
    );
  }

  const shift = current?.data || null;
  const history = shifts?.data || [];

  return (
    <Page>
      <div className="mb-6">
        <h3 className="text-2xl text-restro-text">{t("shift.title")}</h3>
        <p className="text-sm text-gray-500">{t("shift.subtitle")}</p>
      </div>

      {!shift ? (
        <Card title={t("shift.open")}>
          <form onSubmit={openShift} className="grid gap-4 md:grid-cols-2">
            <Field label={t("shift.opening_float")}>
              <input
                type="number"
                min="0"
                step="0.01"
                className={inputClass}
                value={openingFloat}
                onChange={(e) => setOpeningFloat(e.target.value)}
              />
            </Field>
            <Field label={t("common.notes")}>
              <input
                className={inputClass}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </Field>
            <div className="md:col-span-2">
              <PrimaryButton type="submit" disabled={busy}>
                {t("shift.open")}
              </PrimaryButton>
            </div>
          </form>
        </Card>
      ) : (
        <Card title={`${t("shift.title")} #${shift.id}`}>
          <div className="grid gap-4 md:grid-cols-4">
            <div>
              <p className="text-xs text-gray-500">{t("shift.started_at")}</p>
              <p>{shift.started_at ? new Date(shift.started_at).toLocaleString() : "-"}</p>
            </div>
            <div>
              <p className="text-xs text-gray-500">{t("shift.opening_float")}</p>
              <p className="font-mono">{Number(shift.opening_float || 0).toFixed(2)}</p>
            </div>
            <div>
              <p className="text-xs text-gray-500">{t("shift.expected_cash")}</p>
              <p className="font-mono">
                {shift.expected_cash === null ? "-" : Number(shift.expected_cash).toFixed(2)}
              </p>
            </div>
            <div>
              <p className="text-xs text-gray-500">{t("common.status")}</p>
              <p>{t("shift.status_open")}</p>
            </div>
          </div>

          <form onSubmit={closeShift} className="mt-6 grid gap-3 md:grid-cols-3">
            <Field label={t("shift.actual_cash")}>
              <input
                type="number"
                min="0"
                step="0.01"
                className={inputClass}
                value={actualCash}
                onChange={(e) => setActualCash(e.target.value)}
              />
            </Field>
            <Field label={t("shift.variance_reason")}>
              <input
                className={inputClass}
                value={varianceReason}
                onChange={(e) => setVarianceReason(e.target.value)}
              />
            </Field>
            <div className="flex items-end">
              <PrimaryButton type="submit" disabled={busy}>
                {t("common.close")}
              </PrimaryButton>
            </div>
          </form>
        </Card>
      )}

      <Card>
        {history.length === 0 ? (
          <EmptyState label={t("shift.empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm table-zebra w-full">
              <thead>
                <tr>
                  <th>#</th>
                  <th>{t("common.name")}</th>
                  <th>{t("shift.started_at")}</th>
                  <th>{t("shift.ended_at")}</th>
                  <th>{t("shift.expected_cash")}</th>
                  <th>{t("shift.actual_cash")}</th>
                  <th>{t("common.variance")}</th>
                  <th>{t("common.status")}</th>
                </tr>
              </thead>
              <tbody>
                {history.map((row) => (
                  <tr key={row.id}>
                    <td>{row.id}</td>
                    <td>{row.username}</td>
                    <td>{row.started_at ? new Date(row.started_at).toLocaleString() : "-"}</td>
                    <td>{row.ended_at ? new Date(row.ended_at).toLocaleString() : "-"}</td>
                    <td>
                      {row.expected_cash === null ? "-" : Number(row.expected_cash).toFixed(2)}
                    </td>
                    <td>
                      {row.actual_cash === null ? "-" : Number(row.actual_cash).toFixed(2)}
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
