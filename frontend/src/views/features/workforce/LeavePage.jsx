import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { IconPlus } from "@tabler/icons-react";
import Page from "../../../components/Page";
import "../../../i18n/features/workforce";
import {
  errorMessage,
  leaveApi,
  useEmployees,
  useLeaveBalances,
  useLeaveLedger,
  useLeaveRequests,
  useLeaveTypes,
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

const EMPTY_FORM = {
  employee_id: "",
  leave_type_id: "",
  from_date: "",
  to_date: "",
  reason: "",
  half_day: false,
};

export default function LeavePage() {
  const { t } = useTranslation("workforce");

  const [status, setStatus] = useState("");
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);

  const { data: requests, error, isLoading, mutate } = useLeaveRequests({ status });
  const { data: types } = useLeaveTypes();
  const { data: employees } = useEmployees();
  const { data: balances, mutate: mutateBalances } = useLeaveBalances();
  const { data: ledger, mutate: mutateLedger } = useLeaveLedger();

  const setField = (key) => (event) => {
    const { value, checked, type } = event.target;
    setForm((previous) => ({ ...previous, [key]: type === "checkbox" ? checked : value }));
  };

  const refresh = async () => {
    await mutate();
    await mutateBalances();
    await mutateLedger();
  };

  const handleCreate = async () => {
    if (!form.employee_id || !form.leave_type_id || !form.from_date) {
      toast.error(t("common.required"));
      return;
    }
    setBusy(true);
    try {
      toast.loading(t("common.loading"));
      await leaveApi.createRequest({
        ...form,
        employee_id: Number(form.employee_id),
        leave_type_id: Number(form.leave_type_id),
        to_date: form.to_date || form.from_date,
      });
      toast.dismiss();
      toast.success(t("leave.requested"));
      setModal(null);
      await refresh();
    } catch (err) {
      toast.dismiss();
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusy(false);
    }
  };

  const handleDecision = async (action, request, successKey) => {
    try {
      toast.loading(t("common.loading"));
      await action(request.id, {});
      toast.dismiss();
      toast.success(t(successKey));
      await refresh();
    } catch (err) {
      toast.dismiss();
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  return (
    <Page className="px-8 py-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-restro-text">{t("leave.title")}</h3>
          <p className="mt-1 text-sm text-restro-gray">{t("leave.subtitle")}</p>
        </div>
        <PrimaryButton
          onClick={() => {
            setForm(EMPTY_FORM);
            setModal(true);
          }}
        >
          <IconPlus size={18} /> {t("leave.request_leave")}
        </PrimaryButton>
      </div>

      <Card>
        <div className="flex flex-wrap gap-3">
          <select
            className={`${inputClass} w-52`}
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="">{t("common.all")}</option>
            {["pending", "approved", "rejected", "cancelled"].map((value) => (
              <option key={value} value={value}>
                {t(`leave.status_${value}`)}
              </option>
            ))}
          </select>
        </div>
      </Card>

      {isLoading ? (
        <LoadingState label={t("common.loading")} />
      ) : error ? (
        <ErrorState label={t("leave.load_error")} onRetry={() => mutate()} />
      ) : (
        <Card title={t("leave.title")}>
          <Table
            headers={[
              t("common.employee"),
              t("leave.types_title"),
              t("leave.from_date"),
              t("leave.to_date"),
              t("leave.days"),
              t("common.status"),
              t("common.actions"),
            ]}
            empty={requests.length ? null : <EmptyState label={t("leave.empty")} />}
          >
            {requests.map((request) => (
              <tr key={request.id}>
                <td>{request.employee_name}</td>
                <td>{request.leave_type_name}</td>
                <td>{request.from_date}</td>
                <td>{request.to_date}</td>
                <td>{request.days}</td>
                <td>{t(`leave.status_${request.status}`)}</td>
                <td>
                  <div className="flex gap-1">
                    {request.status === "pending" ? (
                      <>
                        <GhostButton
                          onClick={() =>
                            handleDecision(
                              leaveApi.approveRequest,
                              request,
                              "leave.approved"
                            )
                          }
                        >
                          {t("leave.approve")}
                        </GhostButton>
                        <GhostButton
                          onClick={() =>
                            handleDecision(
                              leaveApi.rejectRequest,
                              request,
                              "leave.rejected"
                            )
                          }
                        >
                          {t("leave.reject")}
                        </GhostButton>
                      </>
                    ) : null}
                    {request.status === "approved" ? (
                      <GhostButton
                        onClick={() =>
                          handleDecision(
                            leaveApi.cancelRequest,
                            request,
                            "leave.cancelled"
                          )
                        }
                      >
                        {t("leave.cancel")}
                      </GhostButton>
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
          </Table>
        </Card>
      )}

      <Card title={t("leave.balances_title")}>
        <Table
          headers={[
            t("common.employee"),
            t("leave.types_title"),
            t("leave.entitled"),
            t("leave.used"),
            t("leave.carried_forward"),
            t("leave.available"),
          ]}
          empty={balances.length ? null : <EmptyState label={t("leave.balances_empty")} />}
        >
          {balances.map((balance) => (
            <tr key={balance.id}>
              <td>{balance.employee_name}</td>
              <td>{balance.leave_type_name}</td>
              <td>{balance.entitled}</td>
              <td>{balance.used}</td>
              <td>{balance.carried_forward}</td>
              <td>{balance.available}</td>
            </tr>
          ))}
        </Table>
      </Card>

      <Card title={t("leave.ledger_title")}>
        <Table
          headers={[
            t("common.employee"),
            t("leave.types_title"),
            t("common.date"),
            t("leave.days"),
            t("leave.available"),
          ]}
          empty={ledger.length ? null : <EmptyState label={t("leave.ledger_empty")} />}
        >
          {ledger.map((entry) => (
            <tr key={entry.id}>
              <td>{entry.employee_name}</td>
              <td>{entry.leave_type_name}</td>
              <td>{String(entry.created_at || "").slice(0, 10)}</td>
              <td>{entry.days}</td>
              <td>{entry.balance_after}</td>
            </tr>
          ))}
        </Table>
      </Card>

      {modal ? (
        <Modal
          title={t("leave.request_leave")}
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
            <Field label={t("common.employee")}>
              <select
                className={inputClass}
                value={form.employee_id}
                onChange={setField("employee_id")}
              >
                <option value="">—</option>
                {employees.map((employee) => (
                  <option key={employee.id} value={employee.id}>
                    {employee.full_name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("leave.types_title")}>
              <select
                className={inputClass}
                value={form.leave_type_id}
                onChange={setField("leave_type_id")}
              >
                <option value="">—</option>
                {types.map((type) => (
                  <option key={type.id} value={type.id}>
                    {type.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("leave.from_date")}>
              <input
                type="date"
                className={inputClass}
                value={form.from_date}
                onChange={setField("from_date")}
              />
            </Field>
            <Field label={t("leave.to_date")}>
              <input
                type="date"
                className={inputClass}
                value={form.to_date}
                onChange={setField("to_date")}
              />
            </Field>
            <div className="sm:col-span-2">
              <Field label={t("leave.reason")}>
                <textarea
                  className={`${inputClass} h-20`}
                  value={form.reason}
                  onChange={setField("reason")}
                />
              </Field>
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={form.half_day}
                onChange={setField("half_day")}
              />
              {t("leave.days")} (0.5)
            </label>
          </div>
        </Modal>
      ) : null}
    </Page>
  );
}
