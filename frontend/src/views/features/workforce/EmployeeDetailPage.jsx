import React, { useMemo } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { IconArrowLeft } from "@tabler/icons-react";
import Page from "../../../components/Page";
import "../../../i18n/features/workforce";
import { useEmployee } from "./api";
import {
  Card,
  EmptyState,
  ErrorState,
  GhostButton,
  LoadingState,
  Table,
} from "./ui";
import { formatMinor } from "./api";

export default function EmployeeDetailPage() {
  const { t } = useTranslation("workforce");
  const { id } = useParams();
  const navigate = useNavigate();
  const { data: employee, error, isLoading } = useEmployee(id);

  const attendance = useMemo(() => employee?.attendance || [], [employee]);
  const roster = useMemo(() => employee?.roster || [], [employee]);
  const balances = useMemo(() => employee?.leave_balances || [], [employee]);
  const payslips = useMemo(() => employee?.payslips || [], [employee]);

  if (isLoading) {
    return (
      <Page className="px-8 py-6">
        <LoadingState label={t("common.loading")} />
      </Page>
    );
  }

  if (error || !employee) {
    return (
      <Page className="px-8 py-6">
        <ErrorState label={t("employees.not_found")} onRetry={() => navigate(-1)} />
      </Page>
    );
  }

  return (
    <Page className="px-8 py-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <GhostButton onClick={() => navigate(-1)}>
            <IconArrowLeft size={16} /> {t("common.back")}
          </GhostButton>
          <div>
            <h3 className="text-2xl font-light text-restro-text">{employee.full_name}</h3>
            <p className="text-sm text-restro-gray">
              {employee.employee_code || "—"} · {employee.designation || t("common.none")}
            </p>
          </div>
        </div>
        <span className="badge badge-outline">
          {t(`employees.status_${employee.status}`)}
        </span>
      </div>

      <div className="grid w-full grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Card title={t("employees.department")}>
          <p className="text-sm">{employee.department_name || t("common.none")}</p>
        </Card>
        <Card title={t("employees.hourly_rate")}>
          <p className="font-mono text-lg">{employee.hourly_rate_formatted}</p>
        </Card>
        <Card title={t("employees.monthly_salary")}>
          <p className="font-mono text-lg">{employee.monthly_salary_formatted}</p>
        </Card>
        <Card title={t("employees.date_joined")}>
          <p className="text-sm">{employee.date_joined || t("common.none")}</p>
        </Card>
      </div>

      <Card title={t("employees.attendance")}>
        <Table
          headers={[
            t("common.date"),
            t("attendance.worked"),
            t("attendance.break"),
            t("attendance.overtime"),
            t("attendance.late"),
            t("common.status"),
          ]}
          empty={
            attendance.length ? null : (
              <EmptyState label={t("attendance.empty")} />
            )
          }
        >
          {attendance.map((entry) => (
            <tr key={entry.id}>
              <td>{entry.attendance_date}</td>
              <td>{entry.worked_minutes}</td>
              <td>{entry.break_minutes}</td>
              <td>{entry.overtime_minutes}</td>
              <td>{entry.late_minutes}</td>
              <td>{t(`attendance.status_${entry.status}`)}</td>
            </tr>
          ))}
        </Table>
      </Card>

      <Card title={t("employees.roster")}>
        <Table
          headers={[t("common.date"), t("schedule.start_time"), t("schedule.end_time"), t("schedule.role")]}
          empty={roster.length ? null : <EmptyState label={t("schedule.empty")} />}
        >
          {roster.map((shift) => (
            <tr key={shift.id}>
              <td>{shift.shift_date}</td>
              <td>{shift.start_time}</td>
              <td>{shift.end_time}</td>
              <td>{shift.role || t("common.none")}</td>
            </tr>
          ))}
        </Table>
      </Card>

      <Card title={t("employees.leave_balance")}>
        <Table
          headers={[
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
              <td>{balance.leave_type_name}</td>
              <td>{balance.entitled}</td>
              <td>{balance.used}</td>
              <td>{balance.carried_forward}</td>
              <td>{balance.available}</td>
            </tr>
          ))}
        </Table>
      </Card>

      <Card title={t("employees.payslips")}>
        <Table
          headers={[
            t("payroll.period_start"),
            t("payroll.gross"),
            t("payroll.net"),
            t("common.status"),
          ]}
          empty={payslips.length ? null : <EmptyState label={t("payroll.slips_empty")} />}
        >
          {payslips.map((slip) => (
            <tr key={slip.id}>
              <td>{slip.period_start}</td>
              <td className="font-mono">{formatMinor(slip.gross_amount_minor)}</td>
              <td className="font-mono">{formatMinor(slip.net_amount_minor)}</td>
              <td>{t(`payroll.slip_status_${slip.status}`)}</td>
            </tr>
          ))}
        </Table>
      </Card>
    </Page>
  );
}
