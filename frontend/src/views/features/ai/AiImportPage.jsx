import React, { useState } from "react";
import SectionTabs from "../../../components/ui/SectionTabs";
import { HUB_TABS } from "../../../config/hubTabs";
import Page from "../../../components/Page";
import toast from "react-hot-toast";
import {
  IconAlertTriangle,
  IconFileUpload,
  IconLoader2,
  IconRobot,
  IconTrash,
} from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useAiTranslation } from "../../../i18n/features/ai";
import {
  commitAiImport,
  errorMessage,
  importMenuPhoto,
  runAiImportPipeline,
  suggestAiColumns,
} from "./api";
import { Card, EmptyState, ErrorState, Field, LoadingState, SimpleTable } from "./ui";

/** Read a file as a base64 string (without the data-url prefix). */
function readAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      resolve(result.includes(",") ? result.split(",")[1] : result);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export default function AiImportPage() {
  const { t } = useAiTranslation();
  const [mode, setMode] = useState("photo");
  const [file, setFile] = useState(null);
  const [text, setText] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);
  const [preview, setPreview] = useState(null);
  const [mapping, setMapping] = useState(null);

  const reset = () => {
    setPreview(null);
    setMapping(null);
    setError(null);
  };

  const handlePhoto = async () => {
    if (!file) return;
    setIsLoading(true);
    setError(null);

    try {
      const base64 = await readAsBase64(file);
      const response = await importMenuPhoto({
        image_base64: base64,
        mime_type: file.type || "image/jpeg",
        filename: file.name,
      });
      setPreview({ ...response.data, records: response.data.proposals || [] });
    } catch (requestError) {
      setError(errorMessage(requestError, t("ai.import.error")));
      toast.error(errorMessage(requestError, t("ai.import.error")));
    } finally {
      setIsLoading(false);
    }
  };

  const handleSpreadsheet = async () => {
    const source = file ? await file.text() : text;
    if (!source || !source.trim()) return;

    setIsLoading(true);
    setError(null);

    try {
      const response = await runAiImportPipeline({ kind: "menu", text: source });
      const data = response.data;

      if (data.phase === "mapping_required") {
        const suggestion = await suggestAiColumns({ headers: data.headers, kind: "menu" });
        setMapping({ headers: data.headers, fields: suggestion.data.fields, mapping: suggestion.data.mapping });
        setPreview(null);
        return;
      }

      setMapping(null);
      setPreview({ ...data, records: data.records || [] });
    } catch (requestError) {
      setError(errorMessage(requestError, t("ai.import.error")));
      toast.error(errorMessage(requestError, t("ai.import.error")));
    } finally {
      setIsLoading(false);
    }
  };

  const handleApplyMapping = async () => {
    if (!mapping) return;
    setIsLoading(true);

    try {
      const source = file ? await file.text() : text;
      const response = await runAiImportPipeline({
        kind: "menu",
        text: source,
        mapping: mapping.mapping,
      });
      setMapping(null);
      setPreview({ ...response.data, records: response.data.records || [] });
    } catch (requestError) {
      setError(errorMessage(requestError, t("ai.import.error")));
      toast.error(errorMessage(requestError, t("ai.import.error")));
    } finally {
      setIsLoading(false);
    }
  };

  const handleCommit = async () => {
    if (!preview) return;
    setIsLoading(true);

    try {
      const records = (preview.records || []).map((record) => ({
        values: record.values || record,
        issues: record.issues || [],
        valid: record.valid !== false,
      }));

      await commitAiImport({
        kind: "menu",
        staged_id: preview.stagedId || null,
        records,
      });
      toast.success(t("ai.import.committed"));
      reset();
    } catch (requestError) {
      toast.error(errorMessage(requestError, t("ai.import.error")));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Page className="px-8 py-6">
      <SectionTabs tabs={HUB_TABS.ai} />
      <div>
        <h3 className="text-3xl font-light text-mealy-text">{t("ai.import.title")}</h3>
        <p className="mt-1 text-sm text-mealy-gray">{t("ai.import.subtitle")}</p>
      </div>

      <div className="mt-6 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setMode("photo")}
          className={`rounded-lg px-3 py-2 text-sm font-semibold ${
            mode === "photo" ? "bg-mealy-green text-white" : "bg-mealy-bg-gray text-mealy-text"
          }`}
        >
          {t("ai.import.menuPhoto")}
        </button>
        <button
          type="button"
          onClick={() => setMode("sheet")}
          className={`rounded-lg px-3 py-2 text-sm font-semibold ${
            mode === "sheet" ? "bg-mealy-green text-white" : "bg-mealy-bg-gray text-mealy-text"
          }`}
        >
          {t("ai.import.spreadsheet")}
        </button>
      </div>

      <Card className="mt-4">
        <div className="flex flex-col gap-4">
          {mode === "photo" ? (
            <>
              <Field label={t("ai.import.upload")}>
                <input
                  type="file"
                  accept="image/*"
                  className="file-input file-input-bordered file-input-sm w-full bg-transparent"
                  onChange={(event) => setFile(event.target.files?.[0] || null)}
                />
              </Field>
              <p className="text-xs text-mealy-gray">{t("ai.import.imageNotice")}</p>
              <button
                type="button"
                disabled={!file || isLoading}
                onClick={handlePhoto}
                className="inline-flex w-fit items-center gap-2 rounded-lg bg-mealy-green px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
              >
                {isLoading ? (
                  <IconLoader2 className="animate-spin" size={16} stroke={iconStroke} />
                ) : (
                  <IconRobot size={16} stroke={iconStroke} />
                )}
                {t("ai.import.extract")}
              </button>
            </>
          ) : (
            <>
              <Field label={t("ai.import.upload")}>
                <input
                  type="file"
                  accept=".csv,.txt,text/csv"
                  className="file-input file-input-bordered file-input-sm w-full bg-transparent"
                  onChange={(event) => setFile(event.target.files?.[0] || null)}
                />
              </Field>
              <Field label="CSV">
                <textarea
                  rows={6}
                  className="textarea textarea-bordered w-full bg-transparent font-mono text-xs"
                  placeholder="Dish Name,Rate"
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                />
              </Field>
              <button
                type="button"
                disabled={(!file && !text.trim()) || isLoading}
                onClick={handleSpreadsheet}
                className="inline-flex w-fit items-center gap-2 rounded-lg bg-mealy-green px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
              >
                {isLoading ? (
                  <IconLoader2 className="animate-spin" size={16} stroke={iconStroke} />
                ) : (
                  <IconFileUpload size={16} stroke={iconStroke} />
                )}
                {t("ai.import.extract")}
              </button>
            </>
          )}
        </div>
      </Card>

      {isLoading && <LoadingState label={t("ai.import.extracting")} />}

      {!isLoading && error && <ErrorState message={error} />}

      {!isLoading && mapping && (
        <Card className="mt-6" title={t("ai.import.mapping")} subtitle={t("ai.import.mappingHint")}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {mapping.fields.map((field) => (
              <Field key={field.name} label={field.label}>
                <select
                  className="select select-bordered select-sm w-full bg-transparent"
                  value={mapping.mapping[field.name] || ""}
                  onChange={(event) =>
                    setMapping({
                      ...mapping,
                      mapping: { ...mapping.mapping, [field.name]: event.target.value || undefined },
                    })
                  }
                >
                  <option value="">{t("ai.import.notMapped")}</option>
                  {mapping.headers.map((header) => (
                    <option key={header} value={header}>
                      {header}
                    </option>
                  ))}
                </select>
              </Field>
            ))}
          </div>
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={handleApplyMapping}
              className="rounded-lg bg-mealy-green px-4 py-2 text-sm font-bold text-white"
            >
              {t("ai.import.apply")}
            </button>
            <button
              type="button"
              onClick={() => setMapping(null)}
              className="rounded-lg bg-mealy-bg-gray px-4 py-2 text-sm font-semibold text-mealy-text"
            >
              {t("ai.import.discard")}
            </button>
          </div>
        </Card>
      )}

      {!isLoading && preview && (
        <Card
          className="mt-6"
          title={t("ai.import.preview")}
          subtitle={t("ai.import.previewHint")}
          actions={
            <button
              type="button"
              disabled={isLoading}
              onClick={handleCommit}
              className="inline-flex items-center gap-2 rounded-lg bg-mealy-green px-3 py-2 text-sm font-bold text-white disabled:opacity-50"
            >
              {isLoading ? (
                <IconLoader2 className="animate-spin" size={16} stroke={iconStroke} />
              ) : (
                <IconRobot size={16} stroke={iconStroke} />
              )}
              {t("ai.import.commit")}
            </button>
          }
        >
          {!preview.records?.length ? (
            <EmptyState message={t("ai.import.empty")} />
          ) : (
            <SimpleTable
              columns={[
                { key: "name", label: t("ai.import.dish") },
                {
                  key: "price",
                  label: t("ai.import.price"),
                  render: (row) => {
                    const values = row.values || row;
                    return values.price === undefined ? "—" : String(values.price);
                  },
                },
                {
                  key: "category",
                  label: t("ai.import.category"),
                  render: (row) => {
                    const values = row.values || row;
                    return values.category || "—";
                  },
                },
                {
                  key: "confidence",
                  label: t("ai.import.confidence"),
                  render: (row) => {
                    const values = row.values || row;
                    if (values.confidence === undefined) return "—";
                    return `${Math.round(Number(values.confidence) * 100)}%`;
                  },
                },
              ]}
              rows={preview.records}
              emptyMessage={t("ai.import.empty")}
            />
          )}
        </Card>
      )}

      {!isLoading && !error && !preview && !mapping && (
        <EmptyState message={t("ai.import.empty")} />
      )}

      <p className="mt-6 flex items-center gap-2 text-xs text-mealy-gray">
        <IconAlertTriangle size={14} stroke={iconStroke} />
        {t("ai.import.imageNotice")}
        <IconTrash size={14} stroke={iconStroke} className="ml-auto" />
      </p>
    </Page>
  );
}
