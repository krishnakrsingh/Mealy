import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { IconPlus } from "@tabler/icons-react";
import Page from "../../../components/Page";
import "../../../i18n/features/workforce";
import { errorMessage, payrollApi, usePayrollRuns } from "./api";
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
import { formatMinor } from "./api";

const EMPTY_FORM = {
  period_start: "",
  period_end: "",
  notes: "",
};

export default function PayrollRunsPage() {
  const { t } = useTranslation("workforce");
  const navigate = useNavigate();

  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);

  const { data: runs, error, isLoading, mutate } = usePayrollRuns();

  const setField = (key) => (event) => {
    const { value } = event.target;
    setForm((previous) => ({ ...previous, [key]: value }));
  };

  const handleCreate = async () => {
    if (!form.period_start || !form.period_end) {
      toast.error(t("common.required"));
      return;
    }
    setBusy(true);
    try {
      toast.loading(t("common.loading"));
      const response = await payrollApi.createRun(form);
      toast.dismiss();
      toast.success(t("payroll.created"));
      setModal(null);
      await mutate();
      const id = response?.data?.data?.id;
      if (id) navigate(`/payroll/runs/${id}`);
    } catch (err) {
      toast.dismiss();
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page className="px-8 py-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-restro-text">{t("payroll.title")}</h3>
          <p className="mt-1 text-sm text-restro-gray">{t("payroll.subtitle")}</p>
        </div>
        <PrimaryButton
          onClick={() => {
            setForm(EMPTY_FORM);
            setModal(true);
          }}
        >
          <IconPlus size={18} /> {t("payroll.create_run")}
        </PrimaryButton>
      </div>

      {isLoading ? (
        <LoadingState label={t("common.loading")} />
      ) : error ? (
        <ErrorState label={t("payroll.load_error")} onRetry={() => mutate()} />
      ) : (
        <Card title={t("payroll.runs_title")}>
          <Table
            headers={[
              t("payroll.period_start"),
              t("payroll.period_end"),
              t("labour_cost.employees"),
              t("payroll.gross"),
              t("payroll.net"),
              t("common.status"),
              t("common.actions"),
            ]}
            empty={runs.length ? null : <EmptyState label={t("payroll.empty")} />}
          >
            {runs.map((run) => (
              <tr key={run.id}>
                <td>{run.period_start}</td>
                <td>{run.period_end}</td>
                <td>{run.employee_count}</td>
                <td className="font-mono">{formatMinor(run.gross_total_minor)}</td>
                <td className="font-mono">{formatMinor(run.net_total_minor)}</td>
                <td>{t(`payroll.status_${run.status}`)}</td>
                <td>
                  <GhostButton onClick={() => navigate(`/dashboard/workforce/payroll/${run.id}`)}>
                    {t("common.actions")}
                  </GhostButton>
                </td>
              </tr>
            ))}
          </Table>
        </Card>
      )}

      {modal ? (
        <Modal
          title={t("payroll.create_run")}
          onClose={() => setModal(null)}
          footer={
            <>
              <GhostButton onClick={() => setModal(null)}>{t("common.cancel")}</GhostButton>
              <PrimaryButton disabled={busy} onClick={handleCreate}>
                {t("common.save")}
              </PrimaryButton>
            </>
          }
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t("payroll.period_start")}>
              <input
                type="date"
                className={inputClass}
                value={form.period_start}
                onChange={setField("period_start")}
              />
            </Field>
            <Field label={t("payroll.period_end")}>
              <input
                type="date"
                className={inputClass}
                value={form.period_end}
                onChange={setField("period_end")}
              />
            </Field>
            <div className="sm:col-span-2">
              <Field label={t("common.notes")}>
                <textarea
                  className={`${inputClass} h-20`}
                  value={form.notes}
                  onChange={setField("notes")}
                />
              </Field>
            </div>
          </div>
        </Modal>
      ) : null}
    </Page>
  );
}
