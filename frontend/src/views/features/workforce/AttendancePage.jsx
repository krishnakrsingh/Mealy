import React, { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { IconDownload, IconLogin, IconLogout, IconQrcode } from "@tabler/icons-react";
import Page from "../../../components/Page";
import "../../../i18n/features/workforce";
import {
  attendanceApi,
  downloadFile,
  downloadXlsx,
  errorMessage,
  useAttendance,
  useAttendanceSummary,
  useEmployees,
  useVenueSecrets,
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
 * @returns {string} today as `YYYY-MM-DD`
 */
const today = () => new Date().toISOString().slice(0, 10);

export default function AttendancePage() {
  const { t } = useTranslation("workforce");

  const [from, setFrom] = useState(`${today().slice(0, 8)}01`);
  const [to, setTo] = useState(today());
  const [employeeId, setEmployeeId] = useState("");
  const [bulk, setBulk] = useState([]);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [correction, setCorrection] = useState(null);
  const [qrPayload, setQrPayload] = useState("");
  const [qrOpen, setQrOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const { data: entries, error, isLoading, mutate } = useAttendance({
    from,
    to,
    employee_id: employeeId,
    perPage: 200,
  });
  const { data: summary } = useAttendanceSummary({ from, to });
  const { data: employees } = useEmployees({ status: "active" });
  const { data: secrets, mutate: mutateSecrets } = useVenueSecrets();

  const stats = useMemo(() => summary || {}, [summary]);

  const run = async (action, successKey) => {
    setBusy(true);
    try {
      toast.loading(t("common.loading"));
      await action();
      toast.dismiss();
      toast.success(t(successKey));
      await mutate();
      await mutateSecrets();
    } catch (err) {
      toast.dismiss();
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusy(false);
    }
  };

  const handleExport = async (format = "csv") => {
    try {
      const url = attendanceApi.exportUrl({ from, to, employee_id: employeeId });
      if (format === "xlsx") {
        await downloadXlsx(url, `attendance-${from}_${to}`);
      } else {
        await downloadFile(url, `attendance-${from}_${to}.csv`);
      }
      toast.success(t("common.success"));
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  const handleBulk = async () => {
    if (!bulk.length) {
      toast.error(t("common.required"));
      return;
    }
    await run(
      () => attendanceApi.bulkClockIn({ employee_ids: bulk.map(Number), date: today() }),
      "attendance.bulk_done"
    );
    setBulkOpen(false);
    setBulk([]);
  };

  const handleCorrection = async () => {
    if (!correction?.reason) {
      toast.error(t("common.required"));
      return;
    }
    await run(
      () =>
        attendanceApi.correct(correction.id, {
          clock_in_at: correction.clock_in_at || undefined,
          clock_out_at: correction.clock_out_at || undefined,
          break_minutes:
            correction.break_minutes === "" ? undefined : Number(correction.break_minutes),
          status: correction.status || undefined,
          reason: correction.reason,
        }),
      "attendance.corrected"
    );
    setCorrection(null);
  };

  return (
    <Page className="px-8 py-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-restro-text">{t("attendance.title")}</h3>
          <p className="mt-1 text-sm text-restro-gray">{t("attendance.subtitle")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <GhostButton onClick={() => setBulkOpen(true)}>
            <IconLogin size={16} /> {t("attendance.bulk_clock_in")}
          </GhostButton>
          <GhostButton onClick={() => setQrOpen(true)}>
            <IconQrcode size={16} /> {t("attendance.qr_clock_in")}
          </GhostButton>
          <GhostButton onClick={() => handleExport("csv")}>
            <IconDownload size={16} /> {t("attendance.export_csv")}
          </GhostButton>
          <GhostButton onClick={() => handleExport("xlsx")}>
            <IconDownload size={16} /> {t("attendance.export_xlsx")}
          </GhostButton>
        </div>
      </div>

      <Card>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <Field label={t("common.from")}>
            <input
              type="date"
              className={inputClass}
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            />
          </Field>
          <Field label={t("common.to")}>
            <input
              type="date"
              className={inputClass}
              value={to}
              onChange={(event) => setTo(event.target.value)}
            />
          </Field>
          <Field label={t("common.employee")}>
            <select
              className={inputClass}
              value={employeeId}
              onChange={(event) => setEmployeeId(event.target.value)}
            >
              <option value="">{t("common.all")}</option>
              {employees.map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.full_name}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </Card>

      <div className="grid w-full grid-cols-2 gap-3 md:grid-cols-4">
        <Card title={t("attendance.summary")}>
          <p className="text-2xl">{stats.total_entries || 0}</p>
        </Card>
        <Card title={t("attendance.worked")}>
          <p className="text-2xl">{Math.round((stats.worked_minutes || 0) / 60)} h</p>
        </Card>
        <Card title={t("attendance.overtime")}>
          <p className="text-2xl">{Math.round((stats.overtime_minutes || 0) / 60)} h</p>
        </Card>
        <Card title={t("attendance.late")}>
          <p className="text-2xl">{stats.late_days || 0}</p>
        </Card>
      </div>

      {isLoading ? (
        <LoadingState label={t("common.loading")} />
      ) : error ? (
        <ErrorState label={t("attendance.load_error")} onRetry={() => mutate()} />
      ) : (
        <Card title={t("attendance.title")}>
          <Table
            headers={[
              t("common.date"),
              t("common.employee"),
              t("attendance.scheduled"),
              t("attendance.worked"),
              t("attendance.break"),
              t("attendance.overtime"),
              t("attendance.late"),
              t("common.status"),
              t("common.actions"),
            ]}
            empty={entries.length ? null : <EmptyState label={t("attendance.empty")} />}
          >
            {entries.map((entry) => (
              <tr key={entry.id}>
                <td>{entry.attendance_date}</td>
                <td>{entry.employee_name}</td>
                <td>
                  {entry.scheduled_start || "—"} → {entry.scheduled_end || "—"}
                </td>
                <td>{entry.worked_minutes}</td>
                <td>{entry.break_minutes}</td>
                <td>{entry.overtime_minutes}</td>
                <td>{entry.late_minutes}</td>
                <td>{t(`attendance.status_${entry.status}`)}</td>
                <td>
                  <div className="flex gap-1">
                    <button
                      title={t("attendance.correction")}
                      className="rounded px-2 py-1 text-xs text-restro-text hover:bg-restro-button-hover"
                      onClick={() =>
                        setCorrection({
                          id: entry.id,
                          clock_in_at: entry.clock_in_at || "",
                          clock_out_at: entry.clock_out_at || "",
                          break_minutes: entry.break_minutes ?? 0,
                          status: entry.status,
                          reason: "",
                        })
                      }
                    >
                      {t("common.edit")}
                    </button>
                    {entry.is_open ? (
                      <button
                        title={t("attendance.clock_out")}
                        className="rounded px-2 py-1 text-xs text-restro-text hover:bg-restro-button-hover"
                        onClick={() =>
                          run(
                            () => attendanceApi.clockOut({ employee_id: entry.employee_id }),
                            "attendance.clocked_out"
                          )
                        }
                      >
                        <IconLogout size={14} />
                      </button>
                    ) : (
                      <button
                        title={t("attendance.clock_in")}
                        className="rounded px-2 py-1 text-xs text-restro-text hover:bg-restro-button-hover"
                        onClick={() =>
                          run(
                            () => attendanceApi.clockIn({ employee_id: entry.employee_id }),
                            "attendance.clocked_in"
                          )
                        }
                      >
                        <IconLogin size={14} />
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </Table>
        </Card>
      )}

      <Card title={t("attendance.qr_title")} subtitle={t("attendance.qr_subtitle")}>
        <Table
          headers={[
            t("attendance.qr_label"),
            t("common.status"),
            t("attendance.created"),
            t("common.actions"),
          ]}
          empty={secrets.length ? null : <EmptyState label={t("attendance.qr_none")} />}
        >
          {secrets.map((secret) => (
            <tr key={secret.id}>
              <td>{secret.label || `#${secret.id}`}</td>
              <td>
                {secret.is_active ? t("attendance.qr_active") : t("attendance.qr_inactive")}
              </td>
              <td>{String(secret.created_at || "").slice(0, 16)}</td>
              <td>
                {secret.is_active ? (
                  <GhostButton
                    onClick={() =>
                      run(() => attendanceApi.revokeSecret(secret.id), "attendance.qr_revoked")
                    }
                  >
                    {t("common.delete")}
                  </GhostButton>
                ) : null}
              </td>
            </tr>
          ))}
        </Table>
        <div className="mt-4">
          <PrimaryButton
            disabled={busy}
            onClick={() => run(() => attendanceApi.generateSecret({}), "attendance.qr_generated")}
          >
            {t("attendance.qr_generate")}
          </PrimaryButton>
        </div>
      </Card>

      {bulkOpen ? (
        <Modal
          title={t("attendance.bulk_clock_in")}
          onClose={() => setBulkOpen(false)}
          footer={
            <>
              <GhostButton onClick={() => setBulkOpen(false)}>{t("common.cancel")}</GhostButton>
              <PrimaryButton disabled={busy} onClick={handleBulk}>
                {t("attendance.bulk_clock_in")}
              </PrimaryButton>
            </>
          }
        >
          <div className="max-h-72 space-y-1 overflow-y-auto">
            {employees.map((employee) => (
              <label key={employee.id} className="flex cursor-pointer items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="checkbox checkbox-sm"
                  checked={bulk.includes(String(employee.id))}
                  onChange={(event) =>
                    setBulk((current) =>
                      event.target.checked
                        ? [...current, String(employee.id)]
                        : current.filter((id) => id !== String(employee.id))
                    )
                  }
                />
                {employee.full_name}
              </label>
            ))}
          </div>
        </Modal>
      ) : null}

      {qrOpen ? (
        <Modal
          title={t("attendance.qr_clock_in")}
          onClose={() => setQrOpen(false)}
          footer={
            <>
              <GhostButton onClick={() => setQrOpen(false)}>{t("common.cancel")}</GhostButton>
              <PrimaryButton
                disabled={busy}
                onClick={async () => {
                  await run(
                    () => attendanceApi.qrClockIn({ qr_payload: qrPayload }),
                    "attendance.qr_scanned"
                  );
                  setQrOpen(false);
                  setQrPayload("");
                }}
              >
                {t("attendance.clock_in")}
              </PrimaryButton>
            </>
          }
        >
          <Field label={t("attendance.qr_payload")}>
            <textarea
              className={`${inputClass} h-24`}
              value={qrPayload}
              onChange={(event) => setQrPayload(event.target.value)}
            />
          </Field>
        </Modal>
      ) : null}

      {correction ? (
        <Modal
          title={t("attendance.correction")}
          onClose={() => setCorrection(null)}
          footer={
            <>
              <GhostButton onClick={() => setCorrection(null)}>{t("common.cancel")}</GhostButton>
              <PrimaryButton disabled={busy} onClick={handleCorrection}>
                {t("common.save")}
              </PrimaryButton>
            </>
          }
        >
          <div className="grid grid-cols-1 gap-3">
            <Field label={t("attendance.clock_in")}>
              <input
                type="datetime-local"
                className={inputClass}
                value={correction.clock_in_at}
                onChange={(event) =>
                  setCorrection((current) => ({ ...current, clock_in_at: event.target.value }))
                }
              />
            </Field>
            <Field label={t("attendance.clock_out")}>
              <input
                type="datetime-local"
                className={inputClass}
                value={correction.clock_out_at}
                onChange={(event) =>
                  setCorrection((current) => ({ ...current, clock_out_at: event.target.value }))
                }
              />
            </Field>
            <Field label={t("attendance.break")}>
              <input
                type="number"
                min="0"
                className={inputClass}
                value={correction.break_minutes}
                onChange={(event) =>
                  setCorrection((current) => ({ ...current, break_minutes: event.target.value }))
                }
              />
            </Field>
            <Field label={t("common.status")}>
              <select
                className={inputClass}
                value={correction.status}
                onChange={(event) =>
                  setCorrection((current) => ({ ...current, status: event.target.value }))
                }
              >
                {["present", "absent", "late", "half_day", "leave", "holiday", "week_off"].map(
                  (value) => (
                    <option key={value} value={value}>
                      {t(`attendance.status_${value}`)}
                    </option>
                  )
                )}
              </select>
            </Field>
            <Field label={t("attendance.correction_reason")}>
              <textarea
                className={`${inputClass} h-20`}
                value={correction.reason}
                onChange={(event) =>
                  setCorrection((current) => ({ ...current, reason: event.target.value }))
                }
              />
            </Field>
          </div>
        </Modal>
      ) : null}
    </Page>
  );
}
