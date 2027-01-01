import React, { useMemo, useState } from "react";
import SectionTabs from "../../../components/ui/SectionTabs";
import { HUB_TABS } from "../../../config/hubTabs";
import Page from "../../../components/Page";
import toast from "react-hot-toast";
import ReactApexChart from "react-apexcharts";
import { IconChartBar, IconLoader2, IconRobot, IconShieldCheck, IconShieldExclamation } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useAiTranslation } from "../../../i18n/features/ai";
import { errorMessage, runAiReport } from "./api";
import { Card, EmptyState, ErrorState, LoadingState } from "./ui";

/** The date windows the report can cover. */
const PERIODS = [
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "last_7days", label: "Last 7 days" },
  { key: "this_month", label: "This month" },
  { key: "last_month", label: "Last month" },
];

/**
 * Format a report value.
 * @param {*} value
 * @param {string} type
 * @param {string} currency
 */
function formatValue(value, type, currency) {
  if (value === null || value === undefined || value === "") return "—";
  if (type === "money") {
    const amount = Number(value);
    if (!Number.isFinite(amount)) return "—";
    try {
      return new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: String(currency || "INR").toUpperCase(),
      }).format(amount);
    } catch (error) {
      return `${currency || "INR"} ${amount.toFixed(2)}`;
    }
  }
  if (type === "number" || type === "quantity") {
    const amount = Number(value);
    return Number.isFinite(amount) ? amount.toLocaleString() : String(value);
  }
  return String(value);
}

/** The summary cards of a report. */
function SummaryGrid({ summary = [], currency }) {
  if (!summary.length) return null;

  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
      {summary.map((entry, index) => (
        <div
          key={`${entry.label}-${index}`}
          className="rounded-xl border border-mealy-border-green bg-background px-4 py-3 shadow-sm"
        >
          <p className="text-xs font-medium text-mealy-text">{entry.label}</p>
          <p className="mt-1 text-lg font-bold text-foreground">
            {formatValue(entry.value, entry.type, currency)}
          </p>
        </div>
      ))}
    </div>
  );
}

/** A report table. */
function DataTable({ table, currency }) {
  const columns = table?.columns || [];
  const rows = table?.rows || [];
  if (!rows.length) return null;

  return (
    <div className="overflow-x-auto">
      <table className="table table-sm table-zebra w-full border border-mealy-border-green">
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key} className="whitespace-nowrap">
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={row.id ?? index}>
              {columns.map((column) => (
                <td key={column.key} className="whitespace-nowrap">
                  {formatValue(row[column.key], column.type, currency)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The charts of a report. */
function ReportCharts({ charts = [], tables = [], currency }) {
  const chartData = useMemo(() => {
    const source = charts.length ? charts : [];

    return source
      .map((chart) => {
        const rows = Array.isArray(chart.data) ? chart.data : [];
        if (!rows.length) return null;

        const first = rows[0] || {};
        const labelKey = Object.keys(first).find((key) => !["total", "revenue", "value", "count"].includes(key));
        const valueKey = ["total", "revenue", "value", "count"].find((key) => first[key] !== undefined);

        if (!labelKey || valueKey === undefined) return null;

        return {
          title: chart.title || "",
          type: chart.type === "pie" ? "donut" : chart.type === "line" ? "area" : "bar",
          labels: rows.map((row) => String(row[labelKey] ?? "-")),
          values: rows.map((row) => Number(row[valueKey] || 0)),
        };
      })
      .filter(Boolean);
  }, [charts]);

  if (!chartData.length) return null;

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
      {chartData.map((chart, index) => (
        <div
          key={`${chart.title}-${index}`}
          className="rounded-xl border border-mealy-border-green bg-background px-5 py-4 shadow-sm"
        >
          <h3 className="mb-3 font-bold text-foreground">{chart.title}</h3>
          <ReactApexChart
            type={chart.type}
            height={280}
            series={[{ name: chart.title, data: chart.values }]}
            options={{
              chart: { toolbar: { show: false }, fontFamily: "inherit" },
              colors: ["#70B56A", "#243922", "#7EA8BE", "#D99A5D", "#C76D7E"],
              dataLabels: { enabled: false },
              legend: { position: "bottom" },
              stroke: { curve: "smooth", width: 3 },
              plotOptions: { bar: { borderRadius: 6, columnWidth: "42%" } },
              xaxis: { categories: chart.labels, labels: { rotate: -35, trim: true } },
            }}
          />
        </div>
      ))}
    </div>
  );
}

export default function AiReportPage() {
  const { t } = useAiTranslation();
  const [question, setQuestion] = useState("");
  const [period, setPeriod] = useState("today");
  const [report, setReport] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);

  const handleAsk = async (event) => {
    event?.preventDefault?.();
    const text = question.trim();
    if (!text) return;

    setIsLoading(true);
    setError(null);

    try {
      const response = await runAiReport({ question: text, type: period });
      setReport(response.data);
    } catch (requestError) {
      setError(errorMessage(requestError, t("ai.report.error")));
      toast.error(errorMessage(requestError, t("ai.report.error")));
    } finally {
      setIsLoading(false);
    }
  };

  const currency = report?.currency || "INR";

  return (
    <Page className="px-8 py-6">
      <SectionTabs tabs={HUB_TABS.ai} />
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-mealy-text">{t("ai.report.title")}</h3>
          <p className="mt-1 text-sm text-mealy-gray">{t("ai.report.subtitle")}</p>
        </div>
      </div>

      <Card className="mt-6">
        <form onSubmit={handleAsk} className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="flex flex-1 items-center gap-2">
            <IconRobot size={20} stroke={iconStroke} className="text-mealy-green" />
            <input
              className="input input-bordered input-sm w-full bg-transparent"
              placeholder={t("ai.report.placeholder")}
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
            />
          </div>
          <select
            className="select select-bordered select-sm bg-transparent"
            value={period}
            onChange={(event) => setPeriod(event.target.value)}
          >
            {PERIODS.map((entry) => (
              <option key={entry.key} value={entry.key}>
                {entry.label}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={isLoading}
            className="inline-flex items-center gap-2 rounded-lg bg-mealy-green px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
          >
            {isLoading ? (
              <IconLoader2 className="animate-spin" size={16} stroke={iconStroke} />
            ) : (
              <IconChartBar size={16} stroke={iconStroke} />
            )}
            {t("ai.report.ask")}
          </button>
        </form>
      </Card>

      {isLoading && <LoadingState label={t("ai.report.thinking")} />}

      {!isLoading && error && <ErrorState message={error} />}

      {!isLoading && !error && !report && (
        <EmptyState message={t("ai.report.empty")} />
      )}

      {!isLoading && report && (
        <div className="mt-8 space-y-8">
          <Card
            title={report.title || t("ai.report.title")}
            subtitle={report.answer}
            actions={
              report.verified ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-700">
                  <IconShieldCheck size={12} stroke={iconStroke} />
                  {t("ai.report.verified")}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-700">
                  <IconShieldExclamation size={12} stroke={iconStroke} />
                  {t("ai.report.unverified")}
                </span>
              )
            }
          >
            <SummaryGrid summary={report.summary} currency={currency} />
          </Card>

          <ReportCharts charts={report.charts} tables={report.tables} currency={currency} />

          {(report.tables || []).map((table, index) => (
            <Card key={`${table.title}-${index}`} title={table.title}>
              <DataTable table={table} currency={currency} />
            </Card>
          ))}
        </div>
      )}
    </Page>
  );
}
