import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import Page from "../../../components/Page";
import "../../../i18n/features/workforce";
import { errorMessage, payrollApi, useEmployees, usePayProfiles } from "./api";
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

const PAY_TYPES = ["hourly", "daily", "monthly", "weekly", "per_shift", "per_cover", "commission"];

const EMPTY_FORM = {
  name: "",
  pay_type: "hourly",
  rate: "",
  overtime_multiplier: 1.5,
  working_days_per_month: 26,
  working_hours_per_day: 8,
  employee_id: "",
  is_active: true,
};

export default function PayProfilesPage() {
  const { t } = useTranslation("workforce");

  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);

  const { data: profiles, error, isLoading, mutate } = usePayProfiles({ includeInactive: "true" });
  const { data: employees } = useEmployees();

  const setField = (key) => (event) => {
    const { value, checked, type } = event.target;
    setForm((previous) => ({ ...previous, [key]: type === "checkbox" ? checked : value }));
  };

  const handleSave = async () => {
    if (!form.name.trim() || form.rate === "") {
      toast.error(t("common.required"));
      return;
    }
    setBusy(true);
    try {
      toast.loading(t("common.loading"));
      const payload = {
        ...form,
        rate: Number(form.rate),
        overtime_multiplier: Number(form.overtime_multiplier),
        working_days_per_month: Number(form.working_days_per_month),
        working_hours_per_day: Number(form.working_hours_per_day),
        employee_id: form.employee_id ? Number(form.employee_id) : null,
      };
      if (modal.mode === "create") {
        await payrollApi.createPayProfile(payload);
        toast.success(t("pay_profiles.created"));
      } else {
        await payrollApi.updatePayProfile(modal.profile.id, payload);
        toast.success(t("pay_profiles.updated"));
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

  const handleDelete = async (profile) => {
    if (!window.confirm(t("common.confirm"))) return;
    try {
      toast.loading(t("common.loading"));
      await payrollApi.removePayProfile(profile.id);
      toast.dismiss();
      toast.success(t("pay_profiles.deleted"));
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
          <h3 className="text-3xl font-light text-restro-text">{t("pay_profiles.title")}</h3>
          <p className="mt-1 text-sm text-restro-gray">{t("pay_profiles.subtitle")}</p>
        </div>
        <PrimaryButton
          onClick={() => {
            setForm(EMPTY_FORM);
            setModal({ mode: "create", profile: null });
          }}
        >
          <IconPlus size={18} /> {t("common.add")}
        </PrimaryButton>
      </div>

      {isLoading ? (
        <LoadingState label={t("common.loading")} />
      ) : error ? (
        <ErrorState label={t("pay_profiles.load_error")} onRetry={() => mutate()} />
      ) : (
        <Card title={t("pay_profiles.title")}>
          <Table
            headers={[
              t("common.name"),
              t("pay_profiles.pay_type"),
              t("pay_profiles.rate"),
              t("common.employee"),
              t("pay_profiles.overtime_multiplier"),
              t("common.status"),
              t("common.actions"),
            ]}
            empty={profiles.length ? null : <EmptyState label={t("pay_profiles.empty")} />}
          >
            {profiles.map((profile) => (
              <tr key={profile.id}>
                <td>{profile.name}</td>
                <td>{t(`pay_profiles.pay_type_${profile.pay_type}`)}</td>
                <td className="font-mono">{profile.rate_formatted}</td>
                <td>{profile.employee_name || t("pay_profiles.default_profile")}</td>
                <td>{profile.overtime_multiplier}</td>
                <td>{profile.is_active ? t("common.active") : t("common.inactive")}</td>
                <td>
                  <div className="flex gap-1">
                    <GhostButton
                      onClick={() => {
                        setForm({
                          name: profile.name,
                          pay_type: profile.pay_type,
                          rate: profile.rate,
                          overtime_multiplier: profile.overtime_multiplier,
                          working_days_per_month: profile.working_days_per_month,
                          working_hours_per_day: profile.working_hours_per_day,
                          employee_id: profile.employee_id || "",
                          is_active: !!profile.is_active,
                        });
                        setModal({ mode: "edit", profile });
                      }}
                    >
                      {t("common.edit")}
                    </GhostButton>
                    <GhostButton onClick={() => handleDelete(profile)}>
                      <IconTrash size={16} />
                    </GhostButton>
                  </div>
                </td>
              </tr>
            ))}
          </Table>
        </Card>
      )}

      {modal ? (
        <Modal
          title={t("pay_profiles.title")}
          onClose={() => setModal(null)}
          footer={
            <>
              <GhostButton onClick={() => setModal(null)}>{t("common.cancel")}</GhostButton>
              <PrimaryButton disabled={busy} onClick={handleSave}>
                {t("common.save")}
              </PrimaryButton>
            </>
          }
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field label={t("pay_profiles.profile_name")}>
                <input className={inputClass} value={form.name} onChange={setField("name")} />
              </Field>
            </div>
            <Field label={t("pay_profiles.pay_type")}>
              <select
                className={inputClass}
                value={form.pay_type}
                onChange={setField("pay_type")}
              >
                {PAY_TYPES.map((value) => (
                  <option key={value} value={value}>
                    {t(`pay_profiles.pay_type_${value}`)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("pay_profiles.rate")}>
              <input
                type="number"
                min="0"
                step="0.01"
                className={inputClass}
                value={form.rate}
                onChange={setField("rate")}
              />
            </Field>
            <Field label={t("common.employee")}>
              <select
                className={inputClass}
                value={form.employee_id}
                onChange={setField("employee_id")}
              >
                <option value="">{t("pay_profiles.default_profile")}</option>
                {employees.map((employee) => (
                  <option key={employee.id} value={employee.id}>
                    {employee.full_name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("pay_profiles.overtime_multiplier")}>
              <input
                type="number"
                min="1"
                step="0.1"
                className={inputClass}
                value={form.overtime_multiplier}
                onChange={setField("overtime_multiplier")}
              />
            </Field>
            <Field label={t("pay_profiles.working_days")}>
              <input
                type="number"
                min="1"
                max="31"
                className={inputClass}
                value={form.working_days_per_month}
                onChange={setField("working_days_per_month")}
              />
            </Field>
            <Field label={t("pay_profiles.working_hours")}>
              <input
                type="number"
                min="1"
                max="24"
                step="0.5"
                className={inputClass}
                value={form.working_hours_per_day}
                onChange={setField("working_hours_per_day")}
              />
            </Field>
          </div>
        </Modal>
      ) : null}
    </Page>
  );
}
