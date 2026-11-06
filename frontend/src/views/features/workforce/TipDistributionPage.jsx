import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import Page from "../../../components/Page";
import "../../../i18n/features/workforce";
import {
  errorMessage,
  formatMinor,
  payrollApi,
  useEmployees,
  useTipDistributions,
} from "./api";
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

/**
 * Today.
 * @returns {string}
 */
const today = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate()
  ).padStart(2, "0")}`;
};

const EMPTY_ALLOCATION = { employee_id: "", weight: 1 };

export default function TipDistributionPage() {
  const { t } = useTranslation("workforce");

  const [modal, setModal] = useState(null);
  const [businessDate, setBusinessDate] = useState(today());
  const [poolMinor, setPoolMinor] = useState("");
  const [allocations, setAllocations] = useState([{ ...EMPTY_ALLOCATION }]);
  const [busy, setBusy] = useState(false);

  const { data: distributions, error, isLoading, mutate } = useTipDistributions();
  const { data: employees } = useEmployees({ status: "active" });

  const run = async (action, successKey) => {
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

  const handleCreate = async () => {
    const pool = Number(poolMinor);
    if (!businessDate || !Number.isFinite(pool) || pool <= 0) {
      toast.error(t("common.required"));
      return;
    }
    const valid = allocations.filter((allocation) => allocation.employee_id);
    if (!valid.length) {
      toast.error(t("common.required"));
      return;
    }
    await run(
      () =>
        payrollApi.createTip({
          business_date: businessDate,
          pool_minor: Math.round(pool * 100),
          allocations: valid.map((allocation) => ({
            employee_id: Number(allocation.employee_id),
            weight: Number(allocation.weight) || 1,
          })),
        }),
      "tips.created"
    );
    setModal(null);
    setPoolMinor("");
    setAllocations([{ ...EMPTY_ALLOCATION }]);
  };

  return (
    <Page className="px-8 py-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-restro-text">{t("tips.title")}</h3>
          <p className="mt-1 text-sm text-restro-gray">{t("tips.subtitle")}</p>
        </div>
        <PrimaryButton
          onClick={() => {
            setModal(true);
          }}
        >
          <IconPlus size={18} /> {t("tips.create")}
        </PrimaryButton>
      </div>

      {isLoading ? (
        <LoadingState label={t("common.loading")} />
      ) : error ? (
        <ErrorState label={t("tips.load_error")} onRetry={() => mutate()} />
      ) : (
        <Card title={t("tips.title")}>
          <Table
            headers={[
              t("tips.business_date"),
              t("tips.pool_total"),
              t("labour_cost.employees"),
              t("common.status"),
              t("common.actions"),
            ]}
            empty={distributions.length ? null : <EmptyState label={t("tips.empty")} />}
          >
            {distributions.map((distribution) => (
              <tr key={distribution.id}>
                <td>{distribution.business_date}</td>
                <td className="font-mono">{formatMinor(distribution.tip_pool_total_minor)}</td>
                <td>{distribution.entries?.length || 0}</td>
                <td>{t(`tips.status_${distribution.status}`)}</td>
                <td>
                  <div className="flex gap-1">
                    {distribution.status === "draft" ? (
                      <GhostButton
                        onClick={() =>
                          run(() => payrollApi.approveTip(distribution.id), "tips.approved")
                        }
                      >
                        {t("tips.approve")}
                      </GhostButton>
                    ) : null}
                    {distribution.status === "approved" ? (
                      <GhostButton
                        onClick={() => run(() => payrollApi.payTip(distribution.id), "tips.paid")}
                      >
                        {t("tips.mark_paid")}
                      </GhostButton>
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
          </Table>
        </Card>
      )}

      {distributions.length ? (
        <Card title={t("tips.allocations")}>
          <div className="space-y-4">
            {distributions.map((distribution) => (
              <div
                key={distribution.id}
                className="rounded-xl border border-restro-border-green p-3 text-restro-text"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium">
                    {distribution.business_date} —{" "}
                    <span className="font-mono">
                      {formatMinor(distribution.tip_pool_total_minor)}
                    </span>
                  </p>
                  <span
                    className={`badge badge-sm ${
                      distribution.is_balanced ? "badge-success" : "badge-error"
                    }`}
                  >
                    {distribution.is_balanced ? t("tips.balanced") : t("tips.unbalanced")}
                  </span>
                </div>
                <Table
                  headers={[t("common.employee"), t("tips.weight"), t("common.amount")]}
                >
                  {(distribution.entries || []).map((entry) => (
                    <tr key={entry.id}>
                      <td>{entry.employee_name || entry.employee_id}</td>
                      <td>{entry.weight}</td>
                      <td className="font-mono">{formatMinor(entry.amount_minor)}</td>
                    </tr>
                  ))}
                </Table>
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      {modal ? (
        <Modal
          title={t("tips.create")}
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
            <Field label={t("tips.business_date")}>
              <input
                type="date"
                className={inputClass}
                value={businessDate}
                onChange={(event) => setBusinessDate(event.target.value)}
              />
            </Field>
            <Field label={t("tips.pool_total")}>
              <input
                type="number"
                min="0.01"
                step="0.01"
                className={inputClass}
                value={poolMinor}
                onChange={(event) => setPoolMinor(event.target.value)}
              />
            </Field>
            <div className="sm:col-span-2">
              <p className="mb-2 text-sm text-gray-500">{t("tips.allocations")}</p>
              {allocations.map((allocation, index) => (
                <div key={index} className="mb-2 flex gap-2">
                  <select
                    className={inputClass}
                    value={allocation.employee_id}
                    onChange={(event) =>
                      setAllocations((current) =>
                        current.map((item, i) =>
                          i === index ? { ...item, employee_id: event.target.value } : item
                        )
                      )
                    }
                  >
                    <option value="">{t("common.employee")}</option>
                    {employees.map((employee) => (
                      <option key={employee.id} value={employee.id}>
                        {employee.full_name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min="0"
                    step="0.1"
                    className={`${inputClass} w-32`}
                    value={allocation.weight}
                    onChange={(event) =>
                      setAllocations((current) =>
                        current.map((item, i) =>
                          i === index ? { ...item, weight: event.target.value } : item
                        )
                      )
                    }
                  />
                  <GhostButton
                    onClick={() =>
                      setAllocations((current) => current.filter((_, i) => i !== index))
                    }
                  >
                    <IconTrash size={16} />
                  </GhostButton>
                </div>
              ))}
              <GhostButton
                onClick={() =>
                  setAllocations((current) => [...current, { ...EMPTY_ALLOCATION }])
                }
              >
                <IconPlus size={16} /> {t("common.add")}
              </GhostButton>
            </div>
          </div>
        </Modal>
      ) : null}
    </Page>
  );
}
