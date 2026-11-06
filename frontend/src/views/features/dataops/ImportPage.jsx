import React, { useMemo, useRef, useState } from "react";
import Page from "../../../components/Page";
import toast from "react-hot-toast";
import { useNavigate } from "react-router-dom";
import { IconChevronRight, IconDownload, IconFileImport, IconTableImport } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useDataOpsTranslation } from "../../../i18n/features/dataops";
import { templateUrl, useImportEntities } from "./api";
import { Card, ErrorState, LoadingState } from "./ui";
import { DATAOPS_ROUTES } from "./routes";

/**
 * Read a file into headers and rows.
 *
 * CSV and TSV are parsed with papaparse, a spreadsheet with SheetJS — both are
 * already part of the platform.
 *
 * @param {File} file
 * @returns {Promise<{headers: string[], rows: string[][]}>}
 */
export async function readTableFile(file) {
  const name = String(file.name || "").toLowerCase();

  if (name.endsWith(".xlsx") || name.endsWith(".xls")) {
    // xlsx now ships from the npm registry (package.json "xlsx"); Vite
    // bundles it as its own chunk (see manualChunks 'sheets').
    const XLSX = await import("xlsx");
    const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const table = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: "" });
    const clean = table.filter((row) => row.some((cell) => String(cell).trim() !== ""));
    if (!clean.length) return { headers: [], rows: [] };
    const headers = clean[0].map((header) => String(header).trim());
    return {
      headers,
      rows: clean.slice(1).map((row) => headers.map((_, index) => (row[index] ?? ""))),
    };
  }

  const { parse } = await import(/* @vite-ignore */ "papaparse");
  return new Promise((resolve, reject) => {
    parse(file, {
      skipEmptyLines: true,
      complete: (result) => {
        const table = result.data || [];
        if (!table.length) {
          resolve({ headers: [], rows: [] });
          return;
        }
        const headers = table[0].map((header) => String(header).trim());
        resolve({
          headers,
          rows: table.slice(1).map((row) => headers.map((_, index) => row[index] ?? "")),
        });
      },
      error: (error) => reject(error),
    });
  });
}

export default function ImportPage() {
  const { t } = useDataOpsTranslation();
  const navigate = useNavigate();
  const inputRef = useRef(null);

  const { data: entities, error, isLoading } = useImportEntities();

  const [entity, setEntity] = useState("");
  const [mode, setMode] = useState("upsert");
  const [file, setFile] = useState(null);
  const [table, setTable] = useState(null);
  const [parsing, setParsing] = useState(false);

  const importable = useMemo(() => entities.filter((item) => !item.readOnly), [entities]);
  const selected = useMemo(
    () => entities.find((item) => item.key === entity) || null,
    [entities, entity]
  );

  const handleFile = async (event) => {
    const picked = event.target.files && event.target.files[0];
    if (!picked) return;

    setFile(picked);
    setParsing(true);
    try {
      const parsed = await readTableFile(picked);
      if (!parsed.headers.length) {
        toast.error(t("dataops.import.noFile"));
        setTable(null);
        return;
      }
      setTable(parsed);
      toast.success(t("dataops.import.fileReady"));
    } catch (parseError) {
      console.error(parseError);
      toast.error(t("dataops.common.error"));
      setTable(null);
    } finally {
      setParsing(false);
    }
  };

  const handleContinue = () => {
    if (!entity) {
      toast.error(t("dataops.import.noEntity"));
      return;
    }
    if (!table) {
      toast.error(t("dataops.import.noFile"));
      return;
    }

    navigate(DATAOPS_ROUTES.importMapping, {
      state: { entity, mode, fileName: file?.name || null, headers: table.headers, rows: table.rows },
    });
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
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <h1 className="text-xl font-bold text-foreground">{t("dataops.import.title")}</h1>
        <button
          type="button"
          className="btn btn-sm dark:rounded-lg"
          onClick={() => window.open(`${templateUrl(entity)}`, "_blank")}
          disabled={!entity}
        >
          <IconDownload stroke={iconStroke} size={18} /> {t("dataops.import.template")}
        </button>
      </div>
      <p className="mt-1 text-sm text-restro-text">{t("dataops.import.subtitle")}</p>

      <div className="mt-6 grid gap-5 lg:grid-cols-2">
        <Card title={t("dataops.import.chooseEntity")}>
          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-restro-text">
              {t("dataops.import.entities")}
            </span>
            <select
              className="select select-bordered w-full"
              value={entity}
              onChange={(event) => setEntity(event.target.value)}
            >
              <option value="">—</option>
              {importable.map((item) => (
                <option key={item.key} value={item.key}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>

          {selected?.description && (
            <p className="mt-2 text-xs text-restro-text">{selected.description}</p>
          )}

          <label className="mt-4 block">
            <span className="mb-1 block text-xs font-semibold text-restro-text">
              {t("dataops.import.mode")}
            </span>
            <select
              className="select select-bordered w-full"
              value={mode}
              onChange={(event) => setMode(event.target.value)}
            >
              <option value="upsert">{t("dataops.import.modeUpsert")}</option>
              <option value="create">{t("dataops.import.modeCreate")}</option>
              <option value="update">{t("dataops.import.modeUpdate")}</option>
            </select>
          </label>
        </Card>

        <Card title={t("dataops.import.selectFile")}>
          <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-restro-border-green px-4 py-8 text-center">
            <IconTableImport stroke={iconStroke} size={44} className="text-restro-green" />
            <p className="text-sm font-semibold text-foreground">{file?.name || t("dataops.import.selectFile")}</p>
            <p className="text-xs text-restro-text">{t("dataops.import.fileNote")}</p>
            <input
              ref={inputRef}
              type="file"
              accept=".csv,.tsv,.txt,.xlsx,.xls"
              className="hidden"
              onChange={handleFile}
            />
            <button
              type="button"
              className="btn btn-sm bg-restro-green text-white hover:bg-restro-green-dark"
              onClick={() => inputRef.current?.click()}
              disabled={parsing}
            >
              <IconFileImport stroke={iconStroke} size={16} />
              {parsing ? t("dataops.common.loading") : t("dataops.import.selectFile")}
            </button>
          </div>

          {table && (
            <p className="mt-3 text-xs text-restro-text">
              {table.headers.length} {t("dataops.common.column").toLowerCase()} · {table.rows.length}{" "}
              {t("dataops.common.rows").toLowerCase()}
            </p>
          )}
        </Card>
      </div>

      <div className="mt-6 flex justify-end gap-2">
        <button
          type="button"
          className="btn btn-sm bg-restro-green text-white hover:bg-restro-green-dark"
          onClick={handleContinue}
        >
          {t("dataops.common.next")} <IconChevronRight stroke={iconStroke} size={16} />
        </button>
      </div>
    </Page>
  );
}
