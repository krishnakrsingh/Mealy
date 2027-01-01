import React, { useMemo, useState } from "react";
import toast from "react-hot-toast";
import Page from "../components/Page";
import {
  IconArrowLeft,
  IconChevronRight,
  IconDownload,
  IconFileSpreadsheet,
  IconLoader2,
  IconSearch,
  IconFilter
} from "@tabler/icons-react";
import { useNavigate, useParams } from "react-router-dom";
import { iconStroke } from "../config/config";
import { CURRENCIES } from "../config/currencies.config";
import { REPORT_CATALOG, REPORT_CATEGORIES } from "../config/reportCatalog";
import { useReport } from "../controllers/reports.controller";
import {
  exportReportToExcel,
  exportReportToPdf,
  formatReportValue,
} from "../utils/reportExports.jsx";
import { getReportPageComponent } from "./reports/reportPageRegistry.jsx";
import NotificationsPage from "./features/analytics/NotificationsPage";
import NotificationTemplatesPage from "./features/analytics/NotificationTemplatesPage";
import OpsHealthPage from "./features/analytics/OpsHealthPage";

const DATE_FILTERS = [
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "last_7days", label: "Last 7 Days" },
  { key: "this_month", label: "This Month" },
  { key: "last_month", label: "Last Month" },
  { key: "custom", label: "Custom Range" },
];

/**
 * The reports that can be opened.
 *
 * Derived from the catalogue so the frontend can never drift away from the
 * catalogue — and the catalogue is kept in sync with the backend registry by
 * `backend/test/analytics/report-catalog.test.js`.
 */
const READY_REPORTS = new Set(
  REPORT_CATALOG.filter((report) => report.status === "ready").map((report) => report.id)
);

/**
 * The analytics screens of the A8 workstream. They live under the reports
 * area so they are reachable without touching the application router.
 */
const ANALYTICS_SCREENS = {
  notifications: { title: "Notifications", component: NotificationsPage },
  "notification-templates": { title: "Notification Templates", component: NotificationTemplatesPage },
  "ops-health": { title: "Operations & Health", component: OpsHealthPage },
};

const categoryAccentClasses = [
  "text-mealy-green bg-mealy-green-10",
  "text-blue-600 bg-blue-50 dark:bg-blue-950/30",
  "text-amber-600 bg-amber-50 dark:bg-amber-950/30",
  "text-fuchsia-600 bg-fuchsia-50 dark:bg-fuchsia-950/30",
  "text-cyan-600 bg-cyan-50 dark:bg-cyan-950/30",
  "text-emerald-600 bg-emerald-50 dark:bg-emerald-950/30",
  "text-rose-600 bg-rose-50 dark:bg-rose-950/30",
  "text-violet-600 bg-violet-50 dark:bg-violet-950/30",
  "text-teal-600 bg-teal-50 dark:bg-teal-950/30",
];

const getDefaultDate = (offsetDays = 0) => {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

function getCurrencySymbol(currencyCode) {
  return CURRENCIES.find((currency) => currency.cc === currencyCode)?.symbol || "";
}

function ReportStatus({ status }) {
  const isReady = status === "ready";
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold tracking-wider uppercase ${isReady ? "bg-mealy-green-10 text-mealy-green" : "bg-mealy-bg-gray text-mealy-text"}`}>
      {isReady ? "Ready" : "Planned"}
    </span>
  );
}

function ReportCard({ report, onOpen }) {
  const Icon = report.icon;

  return (
    <button
      type="button"
      onClick={() => onOpen(report)}
      className="group relative flex h-full flex-col items-start rounded-xl border border-mealy-border-green bg-background p-5 text-left transition-all hover:-translate-y-1 hover:border-mealy-green hover:shadow-md"
    >
      <div className="flex w-full items-start justify-between">
        <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-mealy-bg-gray text-mealy-text transition-colors group-hover:bg-mealy-green-10 group-hover:text-mealy-green">
          <Icon size={20} stroke={iconStroke} />
        </span>
        <ReportStatus status={report.status} />
      </div>

      <div className="mt-4 flex-1">
        <h3 className="font-bold text-foreground group-hover:text-mealy-green">{report.title}</h3>
        <p className="mt-1 line-clamp-2 text-sm text-mealy-text">{report.description}</p>
      </div>

      <div className="mt-4 flex w-full items-center justify-end">
        <span className="flex items-center gap-1 text-xs font-bold text-mealy-text opacity-0 transition-all group-hover:text-mealy-green group-hover:opacity-100">
          Open Report <IconChevronRight size={14} stroke={iconStroke} />
        </span>
      </div>
    </button>
  );
}

const OWNER_DAILY_FIVE = [
  { id: "sales-summary", label: "Sales Summary", hint: "Revenue & order count" },
  { id: "daily-close", label: "Daily Close", hint: "Z-report & variance" },
  { id: "menu-engineering", label: "Menu Engineering", hint: "Stars vs dogs" },
  { id: "low-stock", label: "Low Stock", hint: "Ingredients to restock" },
  { id: "gst-summary", label: "GST Summary", hint: "CGST / SGST / IGST" },
];

const REPORT_LENSES = [
  { key: "All", label: "All", match: null },
  { key: "lens:sales", label: "Sales", match: ["Sales", "Payments"] },
  { key: "lens:menu", label: "Menu & Stock", match: ["Menu", "Inventory"] },
  { key: "lens:floor", label: "Floor & Team", match: ["Operations", "Reservations", "Customers", "Feedback", "Delivery"] },
  { key: "lens:tax", label: "Close & Tax", match: ["Tax & Close"] },
];

function ReportsIndex() {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const normalizedQuery = query.trim().toLowerCase();

  const activeLens = REPORT_LENSES.find((l) => l.key === category);

  const groupedReports = useMemo(() => {
    return REPORT_CATEGORIES.map((categoryName) => {
      const reports = REPORT_CATALOG.filter((report) => {
        if (report.category !== categoryName) return false;
        if (activeLens?.match && !activeLens.match.includes(report.category)) return false;
        if (!activeLens && category !== "All" && report.category !== category) return false;
        if (!normalizedQuery) return true;

        const searchable = [
          report.title,
          report.category,
          report.description,
          report.priority,
          ...(report.keywords || []),
        ].join(" ").toLowerCase();

        return searchable.includes(normalizedQuery);
      });

      return { category: categoryName, reports };
    }).filter((group) => group.reports.length > 0);
  }, [category, normalizedQuery, activeLens]);

  const readyReports = REPORT_CATALOG.filter((report) => report.status === "ready").length;

  return (
    <Page className="min-h-[calc(100vh-10rem)] bg-mealy-bg-gray/20 px-4 py-8">
      <div className="mx-auto max-w-7xl flex flex-col md:flex-row gap-6 lg:gap-10">
        {/* Sidebar */}
        <aside className="w-full md:w-60 lg:w-64 shrink-0">
          <div className="sticky top-20 md:top-24">
            <div className="mb-6 md:mb-8">
              <h1 className="text-3xl font-bold tracking-tight text-foreground">Reports</h1>
              <p className="mt-2 text-sm text-mealy-text">
                Analyze your performance. <span className="font-medium text-foreground">{readyReports} available</span>.
              </p>
            </div>

            {/* Categories */}
            <div>
              <h3 className="mb-3 hidden text-xs font-bold uppercase tracking-wider text-mealy-text md:block">Categories</h3>
              <div className="custom-scroll-wrapper flex gap-2 overflow-x-auto pb-2 md:flex-col md:overflow-visible md:pb-0 md:after:hidden">
                <button
                  type="button"
                  onClick={() => setCategory("All")}
                  className={`flex h-10 shrink-0 items-center justify-between rounded-lg px-4 text-sm font-semibold transition md:h-auto md:shrink md:py-2.5 ${category === "All" ? "bg-mealy-green text-white shadow-md md:shadow-sm" : "bg-mealy-bg-gray text-mealy-text hover:bg-mealy-border-green hover:text-foreground md:bg-transparent md:hover:bg-mealy-bg-gray"}`}
                >
                  <span>All Reports</span>
                  <span className={`hidden md:block rounded-full px-2 py-0.5 text-[10px] ${category === "All" ? "bg-white/20" : "bg-mealy-border-green"}`}>{REPORT_CATALOG.length}</span>
                </button>
                {REPORT_CATEGORIES.map((categoryName) => {
                  const isSelected = category === categoryName;
                  const count = REPORT_CATALOG.filter((r) => r.category === categoryName).length;
                  return (
                    <button
                      key={categoryName}
                      type="button"
                      onClick={() => setCategory(categoryName)}
                      className={`flex h-10 shrink-0 items-center justify-between rounded-lg px-4 text-sm font-semibold transition md:h-auto md:shrink md:py-2.5 ${isSelected ? "bg-mealy-text text-white shadow-md md:shadow-sm" : "bg-mealy-bg-gray text-mealy-text hover:bg-mealy-border-green hover:text-foreground md:bg-transparent md:hover:bg-mealy-bg-gray"}`}
                    >
                      <span>{categoryName}</span>
                      <span className={`hidden md:block rounded-full px-2 py-0.5 text-[10px] ${isSelected ? "bg-white/20 text-white" : "bg-mealy-border-green text-mealy-text"}`}>{count}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </aside>

        {/* Main Content */}
        <div className="min-w-0 flex-1">
          {/* Search */}
          <div className="sticky top-20 z-10 mb-8 rounded-2xl border border-mealy-border-green bg-background/80 p-2 shadow-sm backdrop-blur-md md:top-24">
            <div className="relative">
              <IconSearch className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-mealy-text" size={20} stroke={iconStroke} />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="h-10 w-full rounded-xl border-none bg-transparent pl-11 pr-4 text-sm outline-none transition focus:ring-0 md:h-12"
                placeholder="Search reports by name, keyword, or category..."
              />
            </div>
          </div>

          {/* Owner's Daily 5 pinned bar */}
          {!normalizedQuery && category === "All" ? (
            <section className="mb-8">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-bold uppercase tracking-wider text-mealy-text">
                  Owner&apos;s Daily 5
                </h2>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                {OWNER_DAILY_FIVE.filter((item) => READY_REPORTS.has(item.id)).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigate(`/dashboard/reports/${item.id}`)}
                    className="group rounded-xl border border-mealy-border-green bg-mealy-green-light/60 p-3.5 text-left transition hover:border-mealy-green hover:bg-mealy-green-light hover:shadow-sm"
                  >
                    <p className="text-sm font-bold text-foreground group-hover:text-mealy-green">
                      {item.label}
                    </p>
                    <p className="mt-0.5 text-xs text-mealy-text">{item.hint}</p>
                  </button>
                ))}
              </div>
            </section>
          ) : null}

          {/* 4 owner-friendly workspace tabs */}
          <div className="mb-6 flex flex-wrap gap-2">
            {REPORT_LENSES.map((lens) => {
              const selected = category === lens.key;
              return (
                <button
                  key={lens.key}
                  type="button"
                  onClick={() => setCategory(lens.key)}
                  className={`rounded-full px-4 py-1.5 text-sm font-medium transition ${
                    selected
                      ? "bg-mealy-green text-white shadow-sm"
                      : "border border-mealy-border-green text-mealy-text hover:bg-mealy-button-hover hover:text-foreground"
                  }`}
                >
                  {lens.label}
                </button>
              );
            })}
          </div>

          {/* Analytics & automation screens */}
          <section className="mb-10">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold text-foreground">Analytics & Automation</h2>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {Object.entries(ANALYTICS_SCREENS).map(([key, screen]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => navigate(`/dashboard/reports/${key}`)}
                  className="group flex items-center justify-between rounded-xl border border-mealy-border-green bg-background p-4 text-left transition-all hover:-translate-y-1 hover:border-mealy-green hover:shadow-md"
                >
                  <span className="font-semibold text-foreground group-hover:text-mealy-green">
                    {screen.title}
                  </span>
                  <IconChevronRight size={16} stroke={iconStroke} className="text-mealy-text" />
                </button>
              ))}
            </div>
          </section>

          {/* Reports Grid */}
          <div className="space-y-10">
            {groupedReports.map((group) => (
              <section key={group.category}>
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="text-lg font-bold text-foreground">{group.category}</h2>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {group.reports.map((report) => (
                    <ReportCard key={report.id} report={report} onOpen={(selectedReport) => navigate(`/dashboard/reports/${selectedReport.id}`)} />
                  ))}
                </div>
              </section>
            ))}
          </div>

          {groupedReports.length === 0 && (
            <div className="mt-10 flex flex-col items-center justify-center rounded-2xl border border-dashed border-mealy-border-green bg-background py-20 text-center">
              <IconSearch className="mb-4 text-mealy-text opacity-50" size={48} stroke={iconStroke} />
              <h3 className="text-lg font-bold text-foreground">No reports found</h3>
              <p className="mt-1 text-mealy-text">Try adjusting your search or filter criteria.</p>
              <button
                onClick={() => { setQuery(""); setCategory("All"); }}
                className="mt-4 rounded-lg bg-mealy-bg-gray px-4 py-2 text-sm font-bold text-foreground hover:bg-mealy-border-green"
              >
                Clear Filters
              </button>
            </div>
          )}
        </div>
      </div>
    </Page>
  );
}

function SummaryGrid({ summary, currency }) {
  if (!summary?.length) return null;

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {summary.map((item) => (
        <div key={item.label} className="flex flex-col justify-center rounded-xl border border-mealy-border-green bg-background p-5 shadow-sm">
          <p className="text-sm font-medium text-mealy-text">{item.label}</p>
          <p className="mt-2 text-3xl font-bold tracking-tight text-foreground">{formatReportValue(item.value, item.type, currency)}</p>
        </div>
      ))}
    </div>
  );
}

function DataTable({ table, currency }) {
  return (
    <div className="overflow-hidden rounded-xl border border-mealy-border-green bg-background shadow-sm">
      <div className="border-b border-mealy-border-green bg-mealy-bg-gray/30 px-5 py-4">
        <h2 className="font-bold text-foreground">{table.title}</h2>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-background">
            <tr className="border-b border-mealy-border-green text-mealy-text">
              {(table.columns || []).map((column) => (
                <th key={column.key} className={`whitespace-nowrap px-5 py-3 font-semibold ${column.type === "money" || column.type === "number" || column.type === "quantity" ? "text-right" : ""}`}>
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-mealy-border-green">
            {(table.rows || []).length === 0 && (
              <tr>
                <td colSpan={(table.columns || []).length || 1} className="py-12 text-center text-mealy-text">
                  No data available for this period.
                </td>
              </tr>
            )}
            {(table.rows || []).map((row, rowIndex) => (
              <tr key={row.id || row.invoice_id || row.order_item_id || rowIndex} className="transition-colors hover:bg-mealy-bg-gray/30">
                {(table.columns || []).map((column) => (
                  <td key={column.key} className={`whitespace-nowrap px-5 py-3 ${column.type === "money" || column.type === "number" || column.type === "quantity" ? "text-right tabular-nums" : ""}`}>
                    {formatReportValue(row[column.key], column.type, currency)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ReportFilterBar({ state, setState, isLoading }) {
  const isCustom = state.filter === "custom";

  return (
    <div className="rounded-xl border border-mealy-border-green bg-background p-2 shadow-sm">
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="custom-scroll-wrapper flex gap-1 overflow-x-auto pb-1 xl:pb-0">
          {DATE_FILTERS.map((filter) => (
            <button
              key={filter.key}
              type="button"
              disabled={isLoading}
              onClick={() => {
                if (filter.key === "custom") {
                  setState((current) => ({
                    filter: "custom",
                    fromDate: current.fromDate || getDefaultDate(-6),
                    toDate: current.toDate || getDefaultDate(),
                  }));
                  return;
                }
                setState({ filter: filter.key, fromDate: null, toDate: null });
              }}
              className={`h-10 shrink-0 rounded-lg px-4 text-sm font-semibold transition ${state.filter === filter.key ? "bg-mealy-text text-white shadow-md" : "text-mealy-text hover:bg-mealy-bg-gray hover:text-foreground"} disabled:opacity-50`}
            >
              {filter.label}
            </button>
          ))}
        </div>

        {isCustom && (
          <div className="flex items-center gap-2 xl:w-auto">
            <div className="flex items-center rounded-lg border border-mealy-border-green bg-background px-2 focus-within:border-mealy-green">
              <span className="text-xs font-bold text-mealy-text">From</span>
              <input
                type="date"
                value={state.fromDate || getDefaultDate(-6)}
                onChange={(event) => setState((current) => ({ ...current, fromDate: event.target.value }))}
                className="h-10 border-none bg-transparent px-2 text-sm outline-none"
              />
            </div>
            <span className="text-mealy-text">-</span>
            <div className="flex items-center rounded-lg border border-mealy-border-green bg-background px-2 focus-within:border-mealy-green">
              <span className="text-xs font-bold text-mealy-text">To</span>
              <input
                type="date"
                value={state.toDate || getDefaultDate()}
                onChange={(event) => setState((current) => ({ ...current, toDate: event.target.value }))}
                className="h-10 border-none bg-transparent px-2 text-sm outline-none"
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function ExportMenu({ isExporting, data, onExport }) {
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        disabled={isExporting || !data}
        onClick={() => onExport("excel")}
        className="flex h-10 items-center gap-2 rounded-lg border border-mealy-border-green bg-background px-4 text-sm font-bold text-foreground transition hover:bg-mealy-bg-gray disabled:opacity-50"
      >
        <IconFileSpreadsheet size={18} stroke={iconStroke} /> Excel
      </button>
      <button
        type="button"
        disabled={isExporting || !data}
        onClick={() => onExport("pdf")}
        className="flex h-10 items-center gap-2 rounded-lg bg-mealy-green px-4 text-sm font-bold text-white transition hover:bg-mealy-green/90 disabled:opacity-50"
      >
        <IconDownload size={18} stroke={iconStroke} /> PDF
      </button>
    </div>
  );
}

function PlannedReport({ report }) {
  const Icon = report.icon;
  const navigate = useNavigate();

  return (
    <Page className="bg-mealy-bg-gray/20 px-4 py-8">
      <div className="mx-auto max-w-4xl">
        <button type="button" onClick={() => navigate("/dashboard/reports")} className="mb-6 inline-flex items-center gap-2 text-sm font-bold text-mealy-text transition hover:text-foreground">
          <IconArrowLeft size={18} stroke={iconStroke} /> Back to Reports
        </button>

        <div className="rounded-2xl border border-mealy-border-green bg-background p-8 shadow-sm md:p-10">
          <div className="flex flex-col items-start gap-6 md:flex-row">
            <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-mealy-bg-gray text-mealy-text">
              <Icon size={32} stroke={iconStroke} />
            </span>
            <div>
              <p className="text-sm font-bold uppercase tracking-wider text-mealy-green">{report.category}</p>
              <h1 className="mt-1 text-3xl font-bold text-foreground">{report.title}</h1>
              <p className="mt-3 text-lg text-mealy-text">{report.description}</p>
            </div>
          </div>

          <div className="mt-10 flex items-center gap-3 rounded-xl border border-dashed border-mealy-border-green bg-mealy-bg-gray/30 p-5 text-mealy-text">
            <IconLoader2 className="animate-spin text-mealy-green" size={24} />
            <p>This report is planned for a later phase and is currently being tracked in <span className="font-bold text-foreground">docs/reports-roadmap.md</span>.</p>
          </div>
        </div>
      </div>
    </Page>
  );
}

function ReportDetail({ report }) {
  const navigate = useNavigate();
  const ReportPageComponent = getReportPageComponent(report.id);
  const [filterState, setFilterState] = useState({ filter: "today", fromDate: null, toDate: null });
  const [isExporting, setIsExporting] = useState(false);
  const { data, error, isLoading } = useReport({
    reportId: report.id,
    type: filterState.filter,
    from: filterState.fromDate,
    to: filterState.toDate,
  });

  const filterLabel = DATE_FILTERS.find((filter) => filter.key === filterState.filter)?.label || filterState.filter;
  const currency = getCurrencySymbol(data?.currency);

  const exportReport = async (format) => {
    try {
      setIsExporting(true);
      if (format === "excel") {
        await exportReportToExcel(data, currency);
      } else {
        await exportReportToPdf(data, currency, filterLabel);
      }
      toast.success(`${format === "excel" ? "Excel" : "PDF"} report exported`);
    } catch (error) {
      console.error(error);
      toast.error("Could not export report. Please try again.");
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <Page className="bg-mealy-bg-gray/20 px-4 py-8">
      <div className="mx-auto max-w-7xl">
        <button type="button" onClick={() => navigate("/dashboard/reports")} className="mb-6 inline-flex items-center gap-2 text-sm font-bold text-mealy-text transition hover:text-foreground">
          <IconArrowLeft size={18} stroke={iconStroke} /> Back to Reports
        </button>

        <div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
          <div>
            <div className="flex items-center gap-3">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-mealy-green-10 text-mealy-green">
                <report.icon size={18} stroke={iconStroke} />
              </span>
              <p className="text-sm font-bold uppercase tracking-wider text-mealy-green">{report.category}</p>
            </div>
            <h1 className="mt-3 text-3xl font-bold tracking-tight text-foreground sm:text-4xl">{report.title}</h1>
            <p className="mt-2 text-mealy-text">Showing data for <span className="font-semibold text-foreground">{filterLabel}</span></p>
          </div>

          <ExportMenu isExporting={isExporting} data={data} onExport={exportReport} />
        </div>

        <div className="mt-8">
          <ReportFilterBar state={filterState} setState={setFilterState} isLoading={isLoading} />
        </div>

        {isLoading && (
          <div className="mt-10 flex min-h-[40vh] flex-col items-center justify-center gap-4 text-mealy-text">
            <IconLoader2 className="animate-spin text-mealy-green" size={40} stroke={iconStroke} />
            <p className="font-medium">Crunching the numbers...</p>
          </div>
        )}

        {error && (
          <div className="mt-10 rounded-2xl border border-dashed border-red-200 bg-red-50 p-10 text-center text-red-600 dark:border-red-900/50 dark:bg-red-950/20">
            <h3 className="text-lg font-bold">Failed to load report</h3>
            <p className="mt-1 text-sm opacity-80">There was a problem fetching this data. Please try again later.</p>
          </div>
        )}

        {data && (
          <ReportPageComponent
            report={report}
            data={data}
            currency={currency}
            filterLabel={filterLabel}
            components={{ SummaryGrid, DataTable }}
          />
        )}
      </div>
    </Page>
  );
}

export default function ReportsPage() {
  const { reportId } = useParams();

  // The analytics screens of the workstream are reachable under /dashboard/reports/<screen>.
  const analyticsScreen = reportId ? ANALYTICS_SCREENS[reportId] : null;
  if (analyticsScreen) {
    const Screen = analyticsScreen.component;
    return <Screen />;
  }

  const selectedReport = REPORT_CATALOG.find((report) => report.id === reportId);

  if (reportId && !selectedReport) {
    return (
      <Page className="flex min-h-[50vh] items-center justify-center px-4 py-8">
        <div className="rounded-xl border border-mealy-border-green bg-background p-10 text-center shadow-sm">
          <h2 className="text-xl font-bold text-foreground">Report Not Found</h2>
          <p className="mt-2 text-mealy-text">The report you are looking for doesn't exist or has been moved.</p>
        </div>
      </Page>
    );
  }

  if (selectedReport && (!READY_REPORTS.has(selectedReport.id) || selectedReport.status !== "ready")) {
    return <PlannedReport report={selectedReport} />;
  }

  if (selectedReport) {
    return <ReportDetail report={selectedReport} />;
  }

  return <ReportsIndex />;
}
