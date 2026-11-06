import React, { useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { IconArrowLeft } from "@tabler/icons-react";
import Page from "../../../components/Page";
import "../../../i18n/features/workforce";
import { errorMessage, formatMinor, payrollApi, usePayrollRun } from "./api";
import {
  Card,
  EmptyState,
  ErrorState,
  Field,
  GhostButton,
  LoadingState,
  Modal,
  PrimaryButton,
  Table,
  inputClass,
} from "./ui";

export default function PayrollRunDetailPage() {
  const { t } = useTranslation("workforce");
  const { id } = useParams();
  const navigate = useNavigate();

  const [adjustment, setAdjustment] = useState(null);
  const [busy, setBusy] = useState(false);

  const { data: run, error, isLoading, mutate } = usePayrollRun(id);

  const runAction = async (action, successKey) => {
    setBusy(true);
    try {
      toast.loading(t("common.loading"));
      await action();
      toast.dismiss();
      toast.success(t(successKey));
      await mutate();
    } catch (err) {
      toast.dismiss();
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusy(false);
    }
  };

  const handleAdjustment = async () => {
    if (!adjustment?.amount || Number(adjustment.amount) <= 0) {
      toast.error(t("common.required"));
      return;
    }
    await runAction(
      () =>
        payrollApi.addAdjustment(adjustment.slipId, {
          kind: adjustment.kind,
          amount: Number(adjustment.amount),
          note: adjustment.note || "",
        }),
      "payroll.adjustment_added"
    );
    setAdjustment(null);
  };

  if (isLoading) {
    return (
      <Page className="px-8 py-6">
        <LoadingState label={t("common.loading")} />
      </Page>
    );
  }

  if (error || !run) {
    return (
      <Page className="px-8 py-6">
        <ErrorState label={t("payroll.load_error")} onRetry={() => mutate()} />
      </Page>
    );
  }

  const slips = run.slips || [];

  return (
    <Page className="px-8 py-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <GhostButton onClick={() => navigate("/payroll/runs")}>
            <IconArrowLeft size={16} /> {t("common.back")}
          </GhostButton>
          <div>
            <h3 className="text-2xl font-light text-restro-text">
              {t("payroll.run_title")} — {run.period_start} → {run.period_end}
            </h3>
            <p className="text-sm text-restro-gray">
              {t(`payroll.status_${run.status}`)} · {run.employee_count}{" "}
              {t("labour_cost.employees").toLowerCase()}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {run.status === "draft" ? (
            <PrimaryButton
              disabled={busy}
              onClick={() => runAction(() => payrollApi.processRun(run.id), "payroll.processed")}
            >
              {t("payroll.process")}
            </PrimaryButton>
          ) : null}
          {run.status === "completed" ? (
            <PrimaryButton
              disabled={busy}
              onClick={() => runAction(() => payrollApi.approveRun(run.id), "payroll.approved")}
            >
              {t("payroll.approve")}
            </PrimaryButton>
          ) : null}
          {run.status === "completed" ? (
            <GhostButton
              disabled={busy}
              onClick={() => runAction(() => payrollApi.payRun(run.id), "payroll.paid")}
            >
              {t("payroll.pay")}
            </GhostButton>
          ) : null}
        </div>
      </div>

      <div className="grid w-full grid-cols-1 gap-3 md:grid-cols-3">
        <Card title={t("payroll.gross")}>
          <p className="font-mono text-xl">{formatMinor(run.gross_total_minor)}</p>
        </Card>
        <Card title={t("payroll.deduction")}>
          <p className="font-mono text-xl">{formatMinor(run.deduction_total_minor)}</p>
        </Card>
        <Card title={t("payroll.net")}>
          <p className="font-mono text-xl">{formatMinor(run.net_total_minor)}</p>
        </Card>
      </div>

      <Card title={t("payroll.slips_title")}>
        <Table
          headers={[
            t("common.employee"),
            t("payroll.worked_minutes"),
            t("payroll.overtime"),
            t("payroll.pay_days"),
            t("payroll.basic"),
            t("payroll.tips"),
            t("payroll.deduction"),
            t("payroll.net"),
            t("common.status"),
            t("common.actions"),
          ]}
          empty={slips.length ? null : <EmptyState label={t("payroll.slips_empty")} />}
        >
          {slips.map((slip) => (
            <tr key={slip.id}>
              <td>{slip.employee_name}</td>
              <td>{slip.worked_minutes}</td>
              <td>{slip.overtime_minutes}</td>
              <td>{slip.pay_days}</td>
              <td className="font-mono">{formatMinor(slip.basic_amount_minor)}</td>
              <td className="font-mono">{formatMinor(slip.tip_amount_minor)}</td>
              <td className="font-mono">{formatMinor(slip.deduction_amount_minor)}</td>
              <td className="font-mono">{formatMinor(slip.net_amount_minor)}</td>
              <td>{t(`payroll.slip_status_${slip.status}`)}</td>
              <td>
                {slip.status !== "paid" ? (
                  <GhostButton
                    onClick={() =>
                      setAdjustment({ slipId: slip.id, kind: "bonus", amount: "", note: "" })
                    }
                  >
                    {t("payroll.add_adjustment")}
                  </GhostButton>
                ) : null}
              </td>
            </tr>
          ))}
        </Table>
      </Card>

      {adjustment ? (
        <Modal
          title={t("payroll.add_adjustment")}
          onClose={() => setAdjustment(null)}
          footer={
            <>
              <GhostButton onClick={() => setAdjustment(null)}>{t("common.cancel")}</GhostButton>
              <PrimaryButton disabled={busy} onClick={handleAdjustment}>
                {t("common.save")}
              </PrimaryButton>
            </>
          }
        >
          <div className="grid grid-cols-1 gap-3">
            <Field label={t("payroll.adjustment_kind")}>
              <select
                className={inputClass}
                value={adjustment.kind}
                onChange={(event) =>
                  setAdjustment((current) => ({ ...current, kind: event.target.value }))
                }
              >
                <option value="bonus">{t("payroll.bonus")}</option>
                <option value="deduction">{t("payroll.deduction")}</option>
              </select>
            </Field>
            <Field label={t("payroll.adjustment_amount")}>
              <input
                type="number"
                min="0"
                step="0.01"
                className={inputClass}
                value={adjustment.amount}
                onChange={(event) =>
                  setAdjustment((current) => ({ ...current, amount: event.target.value }))
                }
              />
            </Field>
            <Field label={t("common.notes")}>
              <input
                className={inputClass}
                value={adjustment.note}
                onChange={(event) =>
                  setAdjustment((current) => ({ ...current, note: event.target.value }))
                }
              />
            </Field>
          </div>
        </Modal>
      ) : null}
    </Page>
  );
}
