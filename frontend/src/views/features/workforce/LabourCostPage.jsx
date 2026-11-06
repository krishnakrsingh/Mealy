import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { IconDownload } from "@tabler/icons-react";
import Page from "../../../components/Page";
import "../../../i18n/features/workforce";
import {
  downloadFile,
  downloadXlsx,
  errorMessage,
  formatMinor,
  payrollApi,
  useLabourCost,
} from "./api";
import {
  Card,
  EmptyState,
  ErrorState,
  Field,
  GhostButton,
  LoadingState,
  Table,
  inputClass,
} from "./ui";

/**
 * The first day of the current month.
 * @returns {string}
 */
const monthStart = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
};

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

export default function LabourCostPage() {
  const { t } = useTranslation("workforce");

  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());

  const { data: report, error, isLoading, mutate } = useLabourCost({ from, to });

  const totals = report?.totals || {};
  const departments = report?.by_department || [];
  const employees = report?.employees || [];

  const handleExport = async (format = "csv") => {
    try {
      const url = payrollApi.labourCostExportUrl({ from, to });
      if (format === "xlsx") {
        await downloadXlsx(url, `labour-cost-${from}_${to}`);
      } else {
        await downloadFile(url, `labour-cost-${from}_${to}.csv`);
      }
      toast.success(t("common.success"));
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  return (
    <Page className="px-8 py-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-restro-text">{t("labour_cost.title")}</h3>
          <p className="mt-1 text-sm text-restro-gray">{t("labour_cost.subtitle")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <GhostButton onClick={() => handleExport("csv")}>
            <IconDownload size={16} /> {t("labour_cost.export_csv")}
          </GhostButton>
          <GhostButton onClick={() => handleExport("xlsx")}>
            <IconDownload size={16} /> {t("labour_cost.export_xlsx")}
          </GhostButton>
        </div>
      </div>

      <Card>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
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
        </div>
      </Card>

      {isLoading ? (
        <LoadingState label={t("common.loading")} />
      ) : error ? (
        <ErrorState label={t("labour_cost.load_error")} onRetry={() => mutate()} />
      ) : !report || !employees.length ? (
        <EmptyState label={t("labour_cost.empty")} />
      ) : (
        <>
          <div className="grid w-full grid-cols-1 gap-3 md:grid-cols-4">
            <Card title={t("labour_cost.total_cost")}>
              <p className="font-mono text-xl">{formatMinor(totals.total_cost_minor)}</p>
            </Card>
            <Card title={t("labour_cost.revenue")}>
              <p className="font-mono text-xl">{formatMinor(totals.revenue_minor)}</p>
            </Card>
            <Card title={t("labour_cost.percentage")}>
              <p className="text-xl">{totals.labour_cost_percent ?? 0}%</p>
            </Card>
            <Card title={t("labour_cost.overtime_total")}>
              <p className="text-xl">
                {Math.round((totals.overtime_minutes || 0) / 60)} h
              </p>
            </Card>
          </div>

          <div className="grid w-full grid-cols-1 gap-3 md:grid-cols-3">
            <Card title={t("labour_cost.late_days")}>
              <p className="text-xl">{totals.late_days || 0}</p>
            </Card>
            <Card title={t("labour_cost.absent_days")}>
              <p className="text-xl">{totals.absent_days || 0}</p>
            </Card>
            <Card title={t("labour_cost.leave_days")}>
              <p className="text-xl">{totals.leave_days || 0}</p>
            </Card>
          </div>

          <Card title={t("labour_cost.by_department")}>
            <Table
              headers={[
                t("labour_cost.department"),
                t("labour_cost.employees"),
                t("labour_cost.total_cost"),
                t("labour_cost.overtime_total"),
              ]}
              empty={departments.length ? null : <EmptyState label={t("labour_cost.empty")} />}
            >
              {departments.map((department) => (
                <tr key={department.department_id || "none"}>
                  <td>{department.department_name}</td>
                  <td>{department.employees}</td>
                  <td className="font-mono">
                    {formatMinor(department.total_cost_minor)}
                  </td>
                  <td>
                    {Math.round((department.overtime_minutes || 0) / 60)} h
                  </td>
                </tr>
              ))}
            </Table>
          </Card>

          <Card title={t("labour_cost.per_employee")}>
            <Table
              headers={[
                t("common.employee"),
                t("labour_cost.department"),
                t("payroll.worked_minutes"),
                t("payroll.overtime"),
                t("payroll.pay_days"),
                t("labour_cost.total_cost"),
              ]}
            >
              {employees.map((employee) => (
                <tr key={employee.employee_id}>
                  <td>{employee.employee_name}</td>
                  <td>{employee.department_name}</td>
                  <td>{employee.worked_minutes}</td>
                  <td>{employee.overtime_minutes}</td>
                  <td>{employee.pay_days}</td>
                  <td className="font-mono">
                    {formatMinor(employee.labour_cost_minor)}
                  </td>
                </tr>
              ))}
            </Table>
          </Card>
        </>
      )}
    </Page>
  );
}
