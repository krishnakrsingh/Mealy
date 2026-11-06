import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import Page from "../../../components/Page";
import "../../../i18n/features/workforce";
import { errorMessage, leaveApi, useLeaveTypes } from "./api";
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
  name: "",
  is_paid: true,
  annual_quota: 0,
  max_consecutive_days: "",
  carry_forward: false,
  is_active: true,
};

export default function LeaveTypesPage() {
  const { t } = useTranslation("workforce");

  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);

  const { data: types, error, isLoading, mutate } = useLeaveTypes(true);

  const setField = (key) => (event) => {
    const { value, checked, type } = event.target;
    setForm((previous) => ({ ...previous, [key]: type === "checkbox" ? checked : value }));
  };

  const handleSave = async () => {
    if (!form.name.trim()) {
      toast.error(t("common.required"));
      return;
    }
    setBusy(true);
    try {
      toast.loading(t("common.loading"));
      const payload = {
        ...form,
        annual_quota: Number(form.annual_quota || 0),
        max_consecutive_days: form.max_consecutive_days
          ? Number(form.max_consecutive_days)
          : null,
      };
      if (modal.mode === "create") {
        await leaveApi.createType(payload);
        toast.success(t("leave.type_created"));
      } else {
        await leaveApi.updateType(modal.type.id, payload);
        toast.success(t("leave.type_updated"));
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

  const handleDelete = async (type) => {
    if (!window.confirm(t("common.confirm"))) return;
    try {
      toast.loading(t("common.loading"));
      await leaveApi.removeType(type.id);
      toast.dismiss();
      toast.success(t("leave.type_deleted"));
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
          <h3 className="text-3xl font-light text-restro-text">{t("leave.types_title")}</h3>
          <p className="mt-1 text-sm text-restro-gray">{t("leave.subtitle")}</p>
        </div>
        <PrimaryButton
          onClick={() => {
            setForm(EMPTY_FORM);
            setModal({ mode: "create", type: null });
          }}
        >
          <IconPlus size={18} /> {t("common.add")}
        </PrimaryButton>
      </div>

      {isLoading ? (
        <LoadingState label={t("common.loading")} />
      ) : error ? (
        <ErrorState label={t("leave.load_error")} onRetry={() => mutate()} />
      ) : (
        <Card title={t("leave.types_title")}>
          <Table
            headers={[
              t("leave.type_name"),
              t("leave.is_paid"),
              t("leave.annual_quota"),
              t("leave.max_consecutive"),
              t("leave.carry_forward"),
              t("common.status"),
              t("common.actions"),
            ]}
            empty={types.length ? null : <EmptyState label={t("leave.types_empty")} />}
          >
            {types.map((type) => (
              <tr key={type.id}>
                <td>{type.name}</td>
                <td>{type.is_paid ? t("common.yes") : t("common.no")}</td>
                <td>{type.annual_quota}</td>
                <td>{type.max_consecutive_days || t("common.none")}</td>
                <td>{type.carry_forward ? t("common.yes") : t("common.no")}</td>
                <td>{type.is_active ? t("common.active") : t("common.inactive")}</td>
                <td>
                  <div className="flex gap-1">
                    <GhostButton
                      onClick={() => {
                        setForm({
                          name: type.name,
                          is_paid: !!type.is_paid,
                          annual_quota: type.annual_quota,
                          max_consecutive_days: type.max_consecutive_days || "",
                          carry_forward: !!type.carry_forward,
                          is_active: !!type.is_active,
                        });
                        setModal({ mode: "edit", type });
                      }}
                    >
                      {t("common.edit")}
                    </GhostButton>
                    <GhostButton onClick={() => handleDelete(type)}>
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
          title={t("leave.types_title")}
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
              <Field label={t("leave.type_name")}>
                <input className={inputClass} value={form.name} onChange={setField("name")} />
              </Field>
            </div>
            <Field label={t("leave.annual_quota")}>
              <input
                type="number"
                min="0"
                step="0.5"
                className={inputClass}
                value={form.annual_quota}
                onChange={setField("annual_quota")}
              />
            </Field>
            <Field label={t("leave.max_consecutive")}>
              <input
                type="number"
                min="1"
                className={inputClass}
                value={form.max_consecutive_days}
                onChange={setField("max_consecutive_days")}
              />
            </Field>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={form.is_paid}
                onChange={setField("is_paid")}
              />
              {t("leave.is_paid")}
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={form.carry_forward}
                onChange={setField("carry_forward")}
              />
              {t("leave.carry_forward")}
            </label>
          </div>
        </Modal>
      ) : null}
    </Page>
  );
}
