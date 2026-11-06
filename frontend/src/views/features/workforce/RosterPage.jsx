import React, { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { IconCopy, IconPlus, IconTrash } from "@tabler/icons-react";
import Page from "../../../components/Page";
import "../../../i18n/features/workforce";
import {
  errorMessage,
  scheduleApi,
  useEmployees,
  useRoster,
  useShiftTemplates,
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
 * `YYYY-MM-DD` of a local date.
 * @param {Date} date
 * @returns {string}
 */
const toInputDate = (date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate()
  ).padStart(2, "0")}`;

/**
 * The Monday of the week a date belongs to.
 * @param {string} date `YYYY-MM-DD`
 * @returns {string}
 */
const mondayOf = (date) => {
  const parsed = new Date(`${date}T00:00:00`);
  const weekday = parsed.getDay();
  parsed.setDate(parsed.getDate() + (weekday === 0 ? -6 : 1 - weekday));
  return toInputDate(parsed);
};

const WEEK_DAYS = [1, 2, 3, 4, 5, 6, 7];

const EMPTY_ASSIGNMENT = {
  employee_id: "",
  template_id: "",
  days: [1, 2, 3, 4, 5],
};

const EMPTY_TEMPLATE = {
  name: "",
  start_time: "09:00:00",
  end_time: "17:00:00",
  break_minutes: 60,
  grace_minutes: 10,
};

export default function RosterPage() {
  const { t } = useTranslation("workforce");

  const [weekStart, setWeekStart] = useState(() => mondayOf(toInputDate(new Date())));
  const [assignments, setAssignments] = useState([{ ...EMPTY_ASSIGNMENT }]);
  const [conflicts, setConflicts] = useState([]);
  const [templateModal, setTemplateModal] = useState(null);
  const [templateForm, setTemplateForm] = useState(EMPTY_TEMPLATE);
  const [copyTarget, setCopyTarget] = useState("");
  const [busy, setBusy] = useState(false);

  const weekEnd = useMemo(() => {
    const parsed = new Date(`${weekStart}T00:00:00`);
    parsed.setDate(parsed.getDate() + 6);
    return toInputDate(parsed);
  }, [weekStart]);

  const { data: roster, error, isLoading, mutate } = useRoster({ from: weekStart, to: weekEnd });
  const { data: templates, mutate: mutateTemplates } = useShiftTemplates();
  const { data: employees } = useEmployees({ status: "active" });

  const byDate = useMemo(() => {
    const map = new Map();
    for (const shift of roster) {
      if (!map.has(shift.shift_date)) map.set(shift.shift_date, []);
      map.get(shift.shift_date).push(shift);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [roster]);

  const run = async (action, successKey) => {
    setBusy(true);
    try {
      toast.loading(t("common.loading"));
      await action();
      toast.dismiss();
      toast.success(t(successKey));
      await mutate();
      await mutateTemplates();
    } catch (err) {
      toast.dismiss();
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateWeek = async () => {
    const payload = {
      week_start: weekStart,
      assignments: assignments
        .filter((assignment) => assignment.employee_id && assignment.template_id)
        .map((assignment) => ({
          employee_id: Number(assignment.employee_id),
          template_id: Number(assignment.template_id),
          days: assignment.days,
        })),
    };
    if (!payload.assignments.length) {
      toast.error(t("common.required"));
      return;
    }
    setBusy(true);
    try {
      toast.loading(t("common.loading"));
      const response = await scheduleApi.createWeek(payload);
      const data = response?.data?.data || {};
      setConflicts(data.conflicts || []);
      toast.dismiss();
      toast.success(t("common.success"));
      await mutate();
    } catch (err) {
      toast.dismiss();
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusy(false);
    }
  };

  const handleCopyWeek = async () => {
    if (!copyTarget) {
      toast.error(t("common.required"));
      return;
    }
    setBusy(true);
    try {
      toast.loading(t("common.loading"));
      const response = await scheduleApi.copyWeek({
        source_week: weekStart,
        target_week: mondayOf(copyTarget),
      });
      const data = response?.data?.data || {};
      setConflicts(data.conflicts || []);
      toast.dismiss();
      toast.success(t("schedule.copied"));
      await mutate();
    } catch (err) {
      toast.dismiss();
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveTemplate = async () => {
    if (!templateForm.name.trim()) {
      toast.error(t("common.required"));
      return;
    }
    await run(async () => {
      if (templateModal.mode === "create") {
        await scheduleApi.createTemplate(templateForm);
      } else {
        await scheduleApi.updateTemplate(templateModal.template.id, templateForm);
      }
    }, templateModal.mode === "create" ? "schedule.created" : "schedule.updated");
    setTemplateModal(null);
  };

  const conflictLabel = (conflict) => {
    switch (conflict.type) {
      case "OVERLAP":
        return t("schedule.conflict_overlap");
      case "HOLIDAY":
        return t("schedule.conflict_holiday");
      case "MAX_DAILY_HOURS":
        return t("schedule.conflict_daily");
      case "MAX_WEEKLY_HOURS":
        return t("schedule.conflict_weekly");
      case "DUPLICATE":
        return t("schedule.conflict_duplicate");
      default:
        return conflict.type;
    }
  };

  return (
    <Page className="px-8 py-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-restro-text">{t("schedule.title")}</h3>
          <p className="mt-1 text-sm text-restro-gray">{t("schedule.subtitle")}</p>
        </div>
      </div>

      <Card>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <Field label={t("schedule.week_start")}>
            <input
              type="date"
              className={inputClass}
              value={weekStart}
              onChange={(event) => setWeekStart(mondayOf(event.target.value))}
            />
          </Field>
          <Field label={t("common.to")}>
            <input className={inputClass} value={weekEnd} readOnly />
          </Field>
          <Field label={t("schedule.copy_week")}>
            <div className="flex gap-2">
              <input
                type="date"
                className={inputClass}
                value={copyTarget}
                onChange={(event) => setCopyTarget(event.target.value)}
              />
              <GhostButton disabled={busy} onClick={handleCopyWeek}>
                <IconCopy size={16} />
              </GhostButton>
            </div>
          </Field>
        </div>
      </Card>

      <Card
        title={t("schedule.assign")}
        actions={
          <>
            <GhostButton
              onClick={() =>
                setAssignments((current) => [...current, { ...EMPTY_ASSIGNMENT }])
              }
            >
              <IconPlus size={16} /> {t("common.add")}
            </GhostButton>
            <PrimaryButton disabled={busy} onClick={handleCreateWeek}>
              {t("common.create")}
            </PrimaryButton>
          </>
        }
      >
        <div className="space-y-3">
          {assignments.map((assignment, index) => (
            <div key={index} className="grid grid-cols-1 gap-2 md:grid-cols-12">
              <div className="md:col-span-4">
                <select
                  className={inputClass}
                  value={assignment.employee_id}
                  onChange={(event) =>
                    setAssignments((current) =>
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
              </div>
              <div className="md:col-span-4">
                <select
                  className={inputClass}
                  value={assignment.template_id}
                  onChange={(event) =>
                    setAssignments((current) =>
                      current.map((item, i) =>
                        i === index ? { ...item, template_id: event.target.value } : item
                      )
                    )
                  }
                >
                  <option value="">{t("schedule.templates_title")}</option>
                  {templates.map((template) => (
                    <option key={template.id} value={template.id}>
                      {template.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-wrap gap-2 md:col-span-3">
                {WEEK_DAYS.map((day) => (
                  <label key={day} className="flex cursor-pointer items-center gap-1 text-xs">
                    <input
                      type="checkbox"
                      className="checkbox checkbox-xs"
                      checked={assignment.days.includes(day)}
                      onChange={(event) =>
                        setAssignments((current) =>
                          current.map((item, i) =>
                            i === index
                              ? {
                                  ...item,
                                  days: event.target.checked
                                    ? [...item.days, day]
                                    : item.days.filter((d) => d !== day),
                                }
                              : item
                          )
                        )
                      }
                    />
                    {day}
                  </label>
                ))}
              </div>
              <div className="md:col-span-1">
                <GhostButton
                  onClick={() =>
                    setAssignments((current) => current.filter((_, i) => i !== index))
                  }
                >
                  <IconTrash size={16} />
                </GhostButton>
              </div>
            </div>
          ))}
        </div>
      </Card>

      {conflicts.length ? (
        <Card title={t("schedule.conflicts")}>
          <ul className="space-y-1 text-sm text-red-500">
            {conflicts.map((conflict, index) => (
              <li key={index}>
                {conflictLabel(conflict)} — {conflict.employee_id} · {conflict.shift_date}
                {conflict.message ? ` (${conflict.message})` : ""}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {isLoading ? (
        <LoadingState label={t("common.loading")} />
      ) : error ? (
        <ErrorState label={t("schedule.load_error")} onRetry={() => mutate()} />
      ) : (
        <Card title={t("schedule.roster_title")}>
          {byDate.length ? (
            <div className="space-y-4">
              {byDate.map(([date, shifts]) => (
                <div key={date}>
                  <p className="mb-1 text-sm font-medium">{date}</p>
                  <Table
                    headers={[
                      t("common.employee"),
                      t("schedule.start_time"),
                      t("schedule.end_time"),
                      t("schedule.break_minutes"),
                      t("schedule.role"),
                      t("common.actions"),
                    ]}
                  >
                    {shifts.map((shift) => (
                      <tr key={shift.id}>
                        <td>{shift.employee_name}</td>
                        <td>{shift.start_time}</td>
                        <td>{shift.end_time}</td>
                        <td>{shift.break_minutes}</td>
                        <td>{shift.role || t("common.none")}</td>
                        <td>
                          <GhostButton
                            onClick={() =>
                              run(
                                () => scheduleApi.removeShift(shift.id),
                                "schedule.shift_deleted"
                              )
                            }
                          >
                            {t("common.delete")}
                          </GhostButton>
                        </td>
                      </tr>
                    ))}
                  </Table>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState label={t("schedule.empty")} />
          )}
        </Card>
      )}

      <Card
        title={t("schedule.templates_title")}
        actions={
          <PrimaryButton
            onClick={() => {
              setTemplateForm(EMPTY_TEMPLATE);
              setTemplateModal({ mode: "create", template: null });
            }}
          >
            <IconPlus size={16} /> {t("common.add")}
          </PrimaryButton>
        }
      >
        <Table
          headers={[
            t("common.name"),
            t("schedule.start_time"),
            t("schedule.end_time"),
            t("schedule.break_minutes"),
            t("common.actions"),
          ]}
          empty={templates.length ? null : <EmptyState label={t("schedule.templates_empty")} />}
        >
          {templates.map((template) => (
            <tr key={template.id}>
              <td>{template.name}</td>
              <td>{template.start_time}</td>
              <td>{template.end_time}</td>
              <td>{template.break_minutes}</td>
              <td>
                <div className="flex gap-1">
                  <GhostButton
                    onClick={() => {
                      setTemplateForm({
                        name: template.name,
                        start_time: template.start_time,
                        end_time: template.end_time,
                        break_minutes: template.break_minutes,
                        grace_minutes: template.grace_minutes,
                      });
                      setTemplateModal({ mode: "edit", template });
                    }}
                  >
                    {t("common.edit")}
                  </GhostButton>
                  <GhostButton
                    onClick={() =>
                      run(() => scheduleApi.removeTemplate(template.id), "schedule.deleted")
                    }
                  >
                    {t("common.delete")}
                  </GhostButton>
                </div>
              </td>
            </tr>
          ))}
        </Table>
      </Card>

      {templateModal ? (
        <Modal
          title={t("schedule.templates_title")}
          onClose={() => setTemplateModal(null)}
          footer={
            <>
              <GhostButton onClick={() => setTemplateModal(null)}>{t("common.cancel")}</GhostButton>
              <PrimaryButton disabled={busy} onClick={handleSaveTemplate}>
                {t("common.save")}
              </PrimaryButton>
            </>
          }
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field label={t("schedule.template_name")}>
                <input
                  className={inputClass}
                  value={templateForm.name}
                  onChange={(event) =>
                    setTemplateForm((current) => ({ ...current, name: event.target.value }))
                  }
                />
              </Field>
            </div>
            <Field label={t("schedule.start_time")}>
              <input
                type="time"
                className={inputClass}
                value={templateForm.start_time}
                onChange={(event) =>
                  setTemplateForm((current) => ({ ...current, start_time: event.target.value }))
                }
              />
            </Field>
            <Field label={t("schedule.end_time")}>
              <input
                type="time"
                className={inputClass}
                value={templateForm.end_time}
                onChange={(event) =>
                  setTemplateForm((current) => ({ ...current, end_time: event.target.value }))
                }
              />
            </Field>
            <Field label={t("schedule.break_minutes")}>
              <input
                type="number"
                min="0"
                className={inputClass}
                value={templateForm.break_minutes}
                onChange={(event) =>
                  setTemplateForm((current) => ({
                    ...current,
                    break_minutes: Number(event.target.value),
                  }))
                }
              />
            </Field>
            <Field label={t("schedule.grace_minutes")}>
              <input
                type="number"
                min="0"
                className={inputClass}
                value={templateForm.grace_minutes}
                onChange={(event) =>
                  setTemplateForm((current) => ({
                    ...current,
                    grace_minutes: Number(event.target.value),
                  }))
                }
              />
            </Field>
          </div>
        </Modal>
      ) : null}
    </Page>
  );
}
