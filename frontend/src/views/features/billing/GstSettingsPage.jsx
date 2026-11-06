import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import useSWR from "swr";
import { toast } from "react-hot-toast";
import Page from "../../../components/Page";
import "../../../i18n/features/billing";
import { gstApi, errorMessage, fetcher } from "./api";
import {
  Card,
  EmptyState,
  ErrorState,
  Field,
  GhostButton,
  LoadingState,
  PrimaryButton,
  inputClass,
} from "./ui";

const EMPTY_HSN = { hsn_code: "", sac_code: "", description: "", gst_rate: "" };
const EMPTY_FY = { name: "", start_date: "", end_date: "" };
const EMPTY_SERIES = { series_code: "", financial_year: "", prefix: "" };

export default function GstSettingsPage() {
  const { t } = useTranslation("billing");

  const { data: templates, error, isLoading, mutate: mutateTemplates } = useSWR(
    "/gst/tax-templates",
    fetcher
  );
  const { data: hsnCodes, mutate: mutateHsn } = useSWR("/gst/hsn-codes", fetcher);
  const { data: fiscalYears, mutate: mutateFiscal } = useSWR("/gst/fiscal-years", fetcher);
  const { data: billSeries, mutate: mutateSeries } = useSWR("/gst/bill-series", fetcher);
  const { data: exportRows, mutate: mutateExport } = useSWR(
    "/gst/gstr1?format=json",
    fetcher
  );

  const [hsnForm, setHsnForm] = useState(EMPTY_HSN);
  const [fyForm, setFyForm] = useState(EMPTY_FY);
  const [seriesForm, setSeriesForm] = useState(EMPTY_SERIES);
  const [exportRange, setExportRange] = useState({ from: "", to: "" });
  const [busy, setBusy] = useState(false);

  if (isLoading) return <Page><LoadingState label={t("common.loading")} /></Page>;
  if (error) {
    return (
      <Page>
        <ErrorState label={t("common.error_loading")} onRetry={() => mutateTemplates()} />
      </Page>
    );
  }

  const saveHsn = async (event) => {
    event.preventDefault();
    try {
      await gstApi.saveHsnCode({ ...hsnForm, gst_rate: Number(hsnForm.gst_rate) || 0 });
      toast.success(t("gst.saved"));
      setHsnForm(EMPTY_HSN);
      mutateHsn();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  const saveFiscalYear = async (event) => {
    event.preventDefault();
    try {
      await gstApi.saveFiscalYear(fyForm);
      toast.success(t("gst.saved"));
      setFyForm(EMPTY_FY);
      mutateFiscal();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  const saveSeries = async (event) => {
    event.preventDefault();
    try {
      await gstApi.saveBillSeries(seriesForm);
      toast.success(t("gst.saved"));
      setSeriesForm(EMPTY_SERIES);
      mutateSeries();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  const refreshExport = async () => {
    setBusy(true);
    try {
      const params = {};
      if (exportRange.from) params.from = exportRange.from;
      if (exportRange.to) params.to = exportRange.to;
      const res = await gstApi.gstr1(params);
      mutateExport({ data: res.data?.data }, false);
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusy(false);
    }
  };

  const downloadCsv = async () => {
    setBusy(true);
    try {
      const params = {};
      if (exportRange.from) params.from = exportRange.from;
      if (exportRange.to) params.to = exportRange.to;
      const res = await gstApi.gstr1({ ...params, format: "csv" });
      const blob = new Blob([res.data], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "gstr1.csv";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusy(false);
    }
  };

  const templateRows = templates?.data || [];
  const hsnRows = hsnCodes?.data || [];
  const fyRows = fiscalYears?.data || [];
  const seriesRows = billSeries?.data || [];
  const rows = exportRows?.data?.rows || [];

  return (
    <Page>
      <div className="mb-6">
        <h3 className="text-2xl text-restro-text">{t("gst.title")}</h3>
        <p className="text-sm text-gray-500">{t("gst.subtitle")}</p>
      </div>

      <Card title={t("gst.templates")}>
        {templateRows.length === 0 ? (
          <EmptyState label={t("gst.templates_empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm table-zebra w-full">
              <thead>
                <tr>
                  <th>{t("common.name")}</th>
                  <th>{t("common.description")}</th>
                  <th>{t("gst.is_default")}</th>
                  <th>{t("gst.template_lines")}</th>
                </tr>
              </thead>
              <tbody>
                {templateRows.map((template) => (
                  <tr key={template.id}>
                    <td>{template.name}</td>
                    <td>{template.description || "-"}</td>
                    <td>{template.is_default ? t("common.yes") : t("common.no")}</td>
                    <td>{template.line_count ?? 0}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title={t("gst.hsn")}>
        <form onSubmit={saveHsn} className="grid gap-4 md:grid-cols-4">
          <Field label={t("gst.hsn_code")}>
            <input
              className={inputClass}
              value={hsnForm.hsn_code}
              onChange={(e) => setHsnForm((c) => ({ ...c, hsn_code: e.target.value }))}
            />
          </Field>
          <Field label={t("gst.sac_code")}>
            <input
              className={inputClass}
              value={hsnForm.sac_code}
              onChange={(e) => setHsnForm((c) => ({ ...c, sac_code: e.target.value }))}
            />
          </Field>
          <Field label={t("common.description")}>
            <input
              className={inputClass}
              value={hsnForm.description}
              onChange={(e) => setHsnForm((c) => ({ ...c, description: e.target.value }))}
            />
          </Field>
          <Field label={t("gst.gst_rate")}>
            <input
              type="number"
              min="0"
              step="0.01"
              className={inputClass}
              value={hsnForm.gst_rate}
              onChange={(e) => setHsnForm((c) => ({ ...c, gst_rate: e.target.value }))}
            />
          </Field>
          <div className="md:col-span-4">
            <PrimaryButton type="submit">{t("common.save")}</PrimaryButton>
          </div>
        </form>

        <div className="mt-4">
          {hsnRows.length === 0 ? (
            <EmptyState label={t("gst.hsn_empty")} />
          ) : (
            <table className="table table-sm w-full">
              <thead>
                <tr>
                  <th>{t("gst.hsn_code")}</th>
                  <th>{t("gst.sac_code")}</th>
                  <th>{t("common.description")}</th>
                  <th>{t("gst.gst_rate")}</th>
                </tr>
              </thead>
              <tbody>
                {hsnRows.map((row) => (
                  <tr key={row.id}>
                    <td className="font-mono">{row.hsn_code}</td>
                    <td className="font-mono">{row.sac_code || "-"}</td>
                    <td>{row.description || "-"}</td>
                    <td>{Number(row.gst_rate || 0).toFixed(2)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Card>

      <Card title={t("gst.fiscal_years")}>
        <form onSubmit={saveFiscalYear} className="grid gap-4 md:grid-cols-3">
          <Field label={t("gst.fy_name")}>
            <input
              className={inputClass}
              value={fyForm.name}
              onChange={(e) => setFyForm((c) => ({ ...c, name: e.target.value }))}
            />
          </Field>
          <Field label={t("gst.fy_start")}>
            <input
              type="date"
              className={inputClass}
              value={fyForm.start_date}
              onChange={(e) => setFyForm((c) => ({ ...c, start_date: e.target.value }))}
            />
          </Field>
          <Field label={t("gst.fy_end")}>
            <input
              type="date"
              className={inputClass}
              value={fyForm.end_date}
              onChange={(e) => setFyForm((c) => ({ ...c, end_date: e.target.value }))}
            />
          </Field>
          <div className="md:col-span-3">
            <PrimaryButton type="submit">{t("common.save")}</PrimaryButton>
          </div>
        </form>

        <div className="mt-4">
          {fyRows.length === 0 ? (
            <EmptyState label={t("gst.fiscal_empty")} />
          ) : (
            <table className="table table-sm w-full">
              <thead>
                <tr>
                  <th>{t("gst.fy_name")}</th>
                  <th>{t("gst.fy_start")}</th>
                  <th>{t("gst.fy_end")}</th>
                  <th>{t("gst.is_closed")}</th>
                </tr>
              </thead>
              <tbody>
                {fyRows.map((row) => (
                  <tr key={row.id}>
                    <td>{row.name}</td>
                    <td>{row.start_date}</td>
                    <td>{row.end_date}</td>
                    <td>{row.is_closed ? t("common.yes") : t("common.no")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Card>

      <Card title={t("gst.bill_series")}>
        <form onSubmit={saveSeries} className="grid gap-4 md:grid-cols-3">
          <Field label={t("gst.series_code")}>
            <input
              className={inputClass}
              value={seriesForm.series_code}
              onChange={(e) =>
                setSeriesForm((c) => ({ ...c, series_code: e.target.value }))
              }
            />
          </Field>
          <Field label={t("gst.financial_year")}>
            <input
              className={inputClass}
              value={seriesForm.financial_year}
              onChange={(e) =>
                setSeriesForm((c) => ({ ...c, financial_year: e.target.value }))
              }
            />
          </Field>
          <Field label={t("gst.prefix")}>
            <input
              className={inputClass}
              value={seriesForm.prefix}
              onChange={(e) => setSeriesForm((c) => ({ ...c, prefix: e.target.value }))}
            />
          </Field>
          <div className="md:col-span-3">
            <PrimaryButton type="submit">{t("common.save")}</PrimaryButton>
          </div>
        </form>

        <div className="mt-4">
          {seriesRows.length === 0 ? (
            <EmptyState label={t("gst.bill_series_empty")} />
          ) : (
            <table className="table table-sm w-full">
              <thead>
                <tr>
                  <th>{t("gst.series_code")}</th>
                  <th>{t("gst.financial_year")}</th>
                  <th>{t("gst.prefix")}</th>
                  <th>{t("gst.next_number")}</th>
                </tr>
              </thead>
              <tbody>
                {seriesRows.map((row) => (
                  <tr key={row.id}>
                    <td className="font-mono">{row.series_code}</td>
                    <td>{row.financial_year}</td>
                    <td>{row.prefix || "-"}</td>
                    <td>{row.next_number}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Card>

      <Card title={t("gst.gstr1")}>
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t("gst.gstr1_from")}>
            <input
              type="date"
              className={inputClass}
              value={exportRange.from}
              onChange={(e) => setExportRange((c) => ({ ...c, from: e.target.value }))}
            />
          </Field>
          <Field label={t("gst.gstr1_to")}>
            <input
              type="date"
              className={inputClass}
              value={exportRange.to}
              onChange={(e) => setExportRange((c) => ({ ...c, to: e.target.value }))}
            />
          </Field>
          <GhostButton type="button" onClick={refreshExport} disabled={busy}>
            {t("gst.gstr1_json")}
          </GhostButton>
          <GhostButton type="button" onClick={downloadCsv} disabled={busy}>
            {t("gst.gstr1_csv")}
          </GhostButton>
        </div>

        <div className="mt-4">
          {rows.length === 0 ? (
            <EmptyState label={t("gst.gstr1_empty")} />
          ) : (
            <div className="overflow-x-auto">
              <table className="table table-sm w-full">
                <thead>
                  <tr>
                    <th>Section</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, index) => (
                    <tr key={index}>
                      <td className="font-mono text-xs">{row.section}</td>
                      <td className="font-mono text-xs">
                        {Object.entries(row)
                          .filter(([key]) => key !== "section")
                          .map(([key, value]) => `${key}=${value}`)
                          .join(" · ")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Card>
    </Page>
  );
}
