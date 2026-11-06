import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import Page from "../../../components/Page";
import "../../../i18n/features/workforce";
import { errorMessage, scheduleApi, useHolidays } from "./api";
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
  holiday_date: "",
  name: "",
  is_optional: false,
};

export default function HolidaysPage() {
  const { t } = useTranslation("workforce");

  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);

  const { data: holidays, error, isLoading, mutate } = useHolidays();

  const setField = (key) => (event) => {
    const { value, checked, type } = event.target;
    setForm((previous) => ({ ...previous, [key]: type === "checkbox" ? checked : value }));
  };

  const handleSave = async () => {
    if (!form.holiday_date || !form.name.trim()) {
      toast.error(t("common.required"));
      return;
    }
    setBusy(true);
    try {
      toast.loading(t("common.loading"));
      if (modal.mode === "create") {
        await scheduleApi.createHoliday(form);
        toast.success(t("holidays.created"));
      } else {
        await scheduleApi.updateHoliday(modal.holiday.id, form);
        toast.success(t("holidays.updated"));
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

  const handleDelete = async (holiday) => {
    if (!window.confirm(t("common.confirm"))) return;
    try {
      toast.loading(t("common.loading"));
      await scheduleApi.removeHoliday(holiday.id);
      toast.dismiss();
      toast.success(t("holidays.deleted"));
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
          <h3 className="text-3xl font-light text-restro-text">{t("holidays.title")}</h3>
          <p className="mt-1 text-sm text-restro-gray">{t("holidays.subtitle")}</p>
        </div>
        <PrimaryButton
          onClick={() => {
            setForm(EMPTY_FORM);
            setModal({ mode: "create", holiday: null });
          }}
        >
          <IconPlus size={18} /> {t("common.add")}
        </PrimaryButton>
      </div>

      {isLoading ? (
        <LoadingState label={t("common.loading")} />
      ) : error ? (
        <ErrorState label={t("holidays.load_error")} onRetry={() => mutate()} />
      ) : (
        <Card title={t("holidays.title")}>
          <Table
            headers={[
              t("holidays.holiday_date"),
              t("holidays.holiday_name"),
              t("holidays.is_optional"),
              t("common.actions"),
            ]}
            empty={holidays.length ? null : <EmptyState label={t("holidays.empty")} />}
          >
            {holidays.map((holiday) => (
              <tr key={holiday.id}>
                <td>{holiday.holiday_date}</td>
                <td>{holiday.name}</td>
                <td>{holiday.is_optional ? t("common.yes") : t("common.no")}</td>
                <td>
                  <div className="flex gap-1">
                    <GhostButton
                      onClick={() => {
                        setForm({
                          holiday_date: holiday.holiday_date,
                          name: holiday.name,
                          is_optional: !!holiday.is_optional,
                        });
                        setModal({ mode: "edit", holiday });
                      }}
                    >
                      {t("common.edit")}
                    </GhostButton>
                    <GhostButton onClick={() => handleDelete(holiday)}>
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
          title={t("holidays.title")}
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
          <div className="grid grid-cols-1 gap-3">
            <Field label={t("holidays.holiday_date")}>
              <input
                type="date"
                className={inputClass}
                value={form.holiday_date}
                onChange={setField("holiday_date")}
              />
            </Field>
            <Field label={t("holidays.holiday_name")}>
              <input className={inputClass} value={form.name} onChange={setField("name")} />
            </Field>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={form.is_optional}
                onChange={setField("is_optional")}
              />
              {t("holidays.is_optional")}
            </label>
          </div>
        </Modal>
      ) : null}
    </Page>
  );
}
