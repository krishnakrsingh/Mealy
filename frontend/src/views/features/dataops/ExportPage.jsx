import React, { useMemo, useState } from "react";
import Page from "../../../components/Page";
import toast from "react-hot-toast";
import { IconDownload } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { REPORT_CATALOG } from "../../../config/reportCatalog";
import { getTenantCurrency } from "../../../helpers/tenantCurrency";
import ApiClient from "../../../helpers/ApiClient";
import { exportReportToExcel } from "../../../utils/reportExports.jsx";
import { useDataOpsTranslation } from "../../../i18n/features/dataops";
import { downloadExport, useExportEntities } from "./api";
import { Card, ErrorState, Field, LoadingState } from "./ui";

/**
 * Save a blob in the browser.
 * @param {Blob} blob
 * @param {string} filename
 */
function saveBlob(blob, filename) {
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.URL.revokeObjectURL(url);
}

/**
 * The first day of the current month.
 * @returns {string}
 */
function firstDayOfMonth() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
}

export default function ExportPage() {
  const { t } = useDataOpsTranslation();
  const { data: entities, error, isLoading } = useExportEntities();

  const [mode, setMode] = useState("data");
  const [entity, setEntity] = useState("");
  const [report, setReport] = useState(REPORT_CATALOG[0]?.id || "");
  const [format, setFormat] = useState("csv");
  const [from, setFrom] = useState(firstDayOfMonth());
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  const [busy, setBusy] = useState(false);

  const selected = useMemo(
    () => entities.find((item) => item.key === entity) || null,
    [entities, entity]
  );

  const handleDownload = async () => {
    if (mode === "data" && !entity) {
      toast.error(t("dataops.export.noEntity"));
      return;
    }
    if (mode === "report" && !report) {
      toast.error(t("dataops.export.noEntity"));
      return;
    }

    setBusy(true);
    try {
      if (mode === "report") {
        // The report helpers of the platform already know how to write a
        // branded workbook — they are reused as they are.
        const response = await ApiClient.get(`/reports/${report}`, {
          params: { type: "custom", from, to },
        });
        await exportReportToExcel(response.data, getTenantCurrency());
      } else {
        const response = await downloadExport(entity, { format, from, to });
        const filename = `${entity}-${new Date().toISOString().slice(0, 10)}.${format}`;
        saveBlob(response.data, filename);
      }
      toast.success(t("dataops.export.started"));
    } catch (requestError) {
      console.error(requestError);
      toast.error(requestError?.response?.data?.message || t("dataops.common.error"));
    } finally {
      setBusy(false);
    }
  };

  if (isLoading) return <LoadingState label={t("dataops.common.loading")} />;
  if (error) {
    return (
      <ErrorState
        message={t("dataops.common.loadingError")}
        onRetry={() => window.location.reload()}
      />
    );
  }

  return (
    <Page>
      <h1 className="text-xl font-bold text-foreground">{t("dataops.export.title")}</h1>
      <p className="mt-1 text-sm text-restro-text">{t("dataops.export.subtitle")}</p>

      <Card className="mt-5">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label={t("dataops.export.chooseEntity")}>
            {mode === "data" ? (
              <select
                className="select select-bordered w-full"
                value={entity}
                onChange={(event) => setEntity(event.target.value)}
              >
                <option value="">—</option>
                {entities.map((item) => (
                  <option key={item.key} value={item.key}>
                    {item.label}
                  </option>
                ))}
              </select>
            ) : (
              <select
                className="select select-bordered w-full"
                value={report}
                onChange={(event) => setReport(event.target.value)}
              >
                {REPORT_CATALOG.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title}
                  </option>
                ))}
              </select>
            )}
          </Field>

          <Field label={t("dataops.common.type")}>
            <div className="join w-full">
              <button
                type="button"
                className={`btn join-item btn-sm flex-1 ${
                  mode === "data" ? "bg-restro-green text-white" : ""
                }`}
                onClick={() => setMode("data")}
              >
                {t("dataops.export.chooseEntity")}
              </button>
              <button
                type="button"
                className={`btn join-item btn-sm flex-1 ${
                  mode === "report" ? "bg-restro-green text-white" : ""
                }`}
                onClick={() => setMode("report")}
              >
                {t("dataops.export.report")}
              </button>
            </div>
          </Field>

          {mode === "data" && (
            <Field label={t("dataops.export.format")}>
              <select
                className="select select-bordered w-full"
                value={format}
                onChange={(event) => setFormat(event.target.value)}
              >
                <option value="csv">{t("dataops.export.csv")}</option>
                <option value="xlsx">{t("dataops.export.xlsx")}</option>
              </select>
            </Field>
          )}

          <Field label={t("dataops.export.from")}>
            <input
              type="date"
              className="input input-bordered w-full"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            />
          </Field>

          <Field label={t("dataops.export.to")}>
            <input
              type="date"
              className="input input-bordered w-full"
              value={to}
              onChange={(event) => setTo(event.target.value)}
            />
          </Field>
        </div>

        {selected?.columns?.length ? (
          <p className="mt-4 text-xs text-restro-text">
            {t("dataops.export.columns")}: {selected.columns.map((column) => column.label).join(", ")}
          </p>
        ) : null}

        <div className="mt-5 flex justify-end">
          <button
            type="button"
            className="btn btn-sm bg-restro-green text-white hover:bg-restro-green-dark"
            onClick={handleDownload}
            disabled={busy}
          >
            <IconDownload stroke={iconStroke} size={16} />
            {busy ? t("dataops.common.loading") : t("dataops.export.download")}
          </button>
        </div>
      </Card>
    </Page>
  );
}
