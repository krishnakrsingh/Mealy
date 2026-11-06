import React, { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import {
  IconPencil,
  IconPlus,
  IconSearch,
  IconUserCheck,
} from "@tabler/icons-react";
import Page from "../../../components/Page";
import "../../../i18n/features/workforce";
import {
  employeesApi,
  errorMessage,
  useDepartments,
  useEmployees,
  useLinkableLogins,
  usePositions,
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
  inputClass,
} from "./ui";

const EMPTY_FORM = {
  full_name: "",
  employee_code: "",
  email: "",
  phone: "",
  designation: "",
  username: "",
  department_id: "",
  position_id: "",
  employment_type: "full_time",
  status: "active",
  date_joined: "",
  hourly_rate: "",
  monthly_salary: "",
  notes: "",
};

export default function EmployeesPage() {
  const { t } = useTranslation("workforce");

  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);

  const { data: employees, error, isLoading, mutate } = useEmployees({ search, status });
  const { data: departments } = useDepartments(true);
  const { data: positions } = usePositions(true);
  const { data: logins } = useLinkableLogins();

  const hasEmployees = useMemo(() => employees.length > 0, [employees]);

  const setField = (key) => (event) => {
    const { value } = event.target;
    setForm((previous) => ({ ...previous, [key]: value }));
  };

  const openCreate = () => {
    setForm(EMPTY_FORM);
    setModal({ mode: "create", employee: null });
  };

  const openEdit = (employee) => {
    setForm({
      ...EMPTY_FORM,
      ...Object.keys(EMPTY_FORM).reduce((acc, key) => {
        if (employee[key] !== undefined && employee[key] !== null) acc[key] = employee[key];
        return acc;
      }, {}),
    });
    setModal({ mode: "edit", employee });
  };

  const handleSave = async () => {
    if (!form.full_name.trim()) {
      toast.error(t("common.required"));
      return;
    }
    setBusy(true);
    try {
      toast.loading(t("common.loading"));
      const payload = {
        ...form,
        department_id: form.department_id || null,
        position_id: form.position_id || null,
        username: form.username || null,
        hourly_rate: form.hourly_rate === "" ? 0 : Number(form.hourly_rate),
        monthly_salary: form.monthly_salary === "" ? 0 : Number(form.monthly_salary),
        date_joined: form.date_joined || null,
      };
      if (modal.mode === "create") {
        await employeesApi.create(payload);
        toast.success(t("employees.created"));
      } else {
        await employeesApi.update(modal.employee.id, payload);
        toast.success(t("employees.updated"));
      }
      toast.dismiss();
      setModal(null);
      await mutate();
    } catch (err) {
      toast.dismiss();
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusy(false);
    }
  };

  const handleTerminate = async (employee) => {
    if (!window.confirm(t("common.confirm"))) return;
    try {
      toast.loading(t("common.loading"));
      await employeesApi.terminate(employee.id, {});
      toast.dismiss();
      toast.success(t("employees.terminated"));
      await mutate();
    } catch (err) {
      toast.dismiss();
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  return (
    <Page className="px-8 py-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-restro-text">{t("employees.title")}</h3>
          <p className="mt-1 text-sm text-restro-gray">{t("employees.subtitle")}</p>
        </div>
        <PrimaryButton onClick={openCreate}>
          <IconPlus size={18} /> {t("employees.title")}
        </PrimaryButton>
      </div>

      <Card>
        <div className="flex flex-wrap gap-3">
          <div className="relative flex-1">
            <IconSearch
              size={18}
              stroke={1.5}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500"
            />
            <input
              className={`${inputClass} pl-9`}
              placeholder={t("common.search")}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <select
            className={`${inputClass} w-48`}
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="">{t("common.all")}</option>
            {["active", "on_leave", "suspended", "terminated", "resigned"].map((value) => (
              <option key={value} value={value}>
                {t(`employees.status_${value}`)}
              </option>
            ))}
          </select>
        </div>
      </Card>

      {isLoading ? (
        <LoadingState label={t("common.loading")} />
      ) : error ? (
        <ErrorState label={t("employees.load_error")} onRetry={() => mutate()} />
      ) : !hasEmployees ? (
        <EmptyState label={t("employees.empty")} />
      ) : (
        <div className="grid w-full grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {employees.map((employee) => (
            <div
              key={employee.id}
              className="flex flex-col justify-between gap-4 rounded-2xl border border-restro-border-green bg-restro-card-bg p-4 text-restro-text"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-lg font-medium">{employee.full_name}</p>
                    <p className="text-xs text-restro-gray">
                      {employee.employee_code || "—"} ·{" "}
                      {employee.designation || t("common.none")}
                    </p>
                  </div>
                  <span className="badge badge-sm badge-outline">
                    {t(`employees.status_${employee.status}`)}
                  </span>
                </div>

                <p className="mt-2 text-xs text-restro-gray">
                  {employee.department_name || t("common.none")}
                  {employee.position_name ? ` · ${employee.position_name}` : ""}
                </p>

                <div className="mt-4 grid grid-cols-2 gap-3">
                  <div className="rounded-xl bg-restro-bg-gray px-3 py-2">
                    <p className="text-[11px] uppercase text-restro-gray">
                      {t("employees.hourly_rate")}
                    </p>
                    <p className="font-mono text-lg">{employee.hourly_rate_formatted}</p>
                  </div>
                  <div className="rounded-xl bg-restro-bg-gray px-3 py-2">
                    <p className="text-[11px] uppercase text-restro-gray">
                      {t("employees.monthly_salary")}
                    </p>
                    <p className="font-mono text-lg">{employee.monthly_salary_formatted}</p>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  title={t("common.edit")}
                  onClick={() => openEdit(employee)}
                  className="flex h-8 w-8 items-center justify-center rounded-full text-restro-text hover:bg-restro-button-hover"
                >
                  <IconPencil stroke={1.5} />
                </button>
                {employee.status !== "terminated" ? (
                  <button
                    title={t("employees.terminated")}
                    onClick={() => handleTerminate(employee)}
                    className="flex h-8 w-8 items-center justify-center rounded-full text-restro-red hover:bg-restro-button-hover"
                  >
                    <IconUserCheck stroke={1.5} />
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}

      {modal ? (
        <Modal
          title={t("employees.title")}
          onClose={() => setModal(null)}
          footer={
            <>
              <GhostButton type="button" onClick={() => setModal(null)}>
                {t("common.cancel")}
              </GhostButton>
              <PrimaryButton type="button" disabled={busy} onClick={handleSave}>
                {t("common.save")}
              </PrimaryButton>
            </>
          }
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field label={t("employees.full_name")}>
                <input className={inputClass} value={form.full_name} onChange={setField("full_name")} />
              </Field>
            </div>
            <Field label={t("employees.employee_code")}>
              <input
                className={inputClass}
                value={form.employee_code}
                onChange={setField("employee_code")}
              />
            </Field>
            <Field label={t("employees.designation")}>
              <input
                className={inputClass}
                value={form.designation}
                onChange={setField("designation")}
              />
            </Field>
            <Field label={t("employees.email")}>
              <input className={inputClass} value={form.email} onChange={setField("email")} />
            </Field>
            <Field label={t("employees.phone")}>
              <input className={inputClass} value={form.phone} onChange={setField("phone")} />
            </Field>
            <Field label={t("employees.department")}>
              <select
                className={inputClass}
                value={form.department_id}
                onChange={setField("department_id")}
              >
                <option value="">{t("common.none")}</option>
                {departments.map((department) => (
                  <option key={department.id} value={department.id}>
                    {department.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("employees.position")}>
              <select
                className={inputClass}
                value={form.position_id}
                onChange={setField("position_id")}
              >
                <option value="">{t("common.none")}</option>
                {positions.map((position) => (
                  <option key={position.id} value={position.id}>
                    {position.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("employees.employment_type")}>
              <select
                className={inputClass}
                value={form.employment_type}
                onChange={setField("employment_type")}
              >
                {["full_time", "part_time", "contract", "intern", "probation", "seasonal"].map(
                  (value) => (
                    <option key={value} value={value}>
                      {t(`employees.employment_type_${value}`)}
                    </option>
                  )
                )}
              </select>
            </Field>
            <Field label={t("employees.status")}>
              <select className={inputClass} value={form.status} onChange={setField("status")}>
                {["active", "on_leave", "suspended", "terminated", "resigned"].map((value) => (
                  <option key={value} value={value}>
                    {t(`employees.status_${value}`)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("employees.username")}>
              <select className={inputClass} value={form.username} onChange={setField("username")}>
                <option value="">{t("common.none")}</option>
                {logins.map((login) => (
                  <option key={login.username} value={login.username}>
                    {login.name || login.username}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("employees.date_joined")}>
              <input
                type="date"
                className={inputClass}
                value={form.date_joined}
                onChange={setField("date_joined")}
              />
            </Field>
            <Field label={t("employees.hourly_rate")}>
              <input
                type="number"
                min="0"
                step="0.01"
                className={inputClass}
                value={form.hourly_rate}
                onChange={setField("hourly_rate")}
              />
            </Field>
            <Field label={t("employees.monthly_salary")}>
              <input
                type="number"
                min="0"
                step="0.01"
                className={inputClass}
                value={form.monthly_salary}
                onChange={setField("monthly_salary")}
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
