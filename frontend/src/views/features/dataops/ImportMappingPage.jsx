import React, { useEffect, useMemo, useState } from "react";
import Page from "../../../components/Page";
import toast from "react-hot-toast";
import { useLocation, useNavigate } from "react-router-dom";
import { IconChevronLeft, IconChevronRight, IconWand } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useDataOpsTranslation } from "../../../i18n/features/dataops";
import { autoMapHeaders, useImportEntity } from "./api";
import { Card, EmptyState, ErrorState, LoadingState } from "./ui";
import { DATAOPS_ROUTES } from "./routes";

export default function ImportMappingPage() {
  const { t } = useDataOpsTranslation();
  const navigate = useNavigate();
  const location = useLocation();

  const state = location.state || {};
  const entityKey = state.entity || "";

  const { data: entity, error, isLoading } = useImportEntity(entityKey);
  const [mapping, setMapping] = useState({});
  const [busy, setBusy] = useState(false);

  const headers = useMemo(() => state.headers || [], [state.headers]);

  useEffect(() => {
    if (!entity || !headers.length) return;
    let cancelled = false;
    setBusy(true);
    autoMapHeaders(entity.key, headers)
      .then((response) => {
        if (cancelled) return;
        setMapping(response?.data?.mapping || {});
      })
      .catch((requestError) => {
        console.error(requestError);
        toast.error(t("dataops.common.error"));
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [entity, headers, t]);

  if (!entityKey) {
    return (
      <Page>
        <EmptyState
          message={t("dataops.import.noFile")}
          action={
            <button
              type="button"
              className="btn btn-sm mt-4 bg-restro-green text-white hover:bg-restro-green-dark"
              onClick={() => navigate(DATAOPS_ROUTES.import)}
            >
              {t("dataops.import.title")}
            </button>
          }
        />
      </Page>
    );
  }

  if (isLoading) return <LoadingState label={t("dataops.common.loading")} />;
  if (error) {
    return <ErrorState message={t("dataops.common.loadingError")} onRetry={() => window.location.reload()} />;
  }

  const fields = (entity?.columns || []).filter((column) => !column.readOnly);
  const mappedCount = Object.keys(mapping).length;

  const handleContinue = () => {
    navigate(DATAOPS_ROUTES.importReview, {
      state: {
        entity: entityKey,
        mode: state.mode || "upsert",
        fileName: state.fileName || null,
        headers,
        rows: state.rows || [],
        mapping,
      },
    });
  };

  return (
    <Page>
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-xl font-bold text-foreground">{t("dataops.mapping.title")}</h1>
          <p className="mt-1 text-sm text-restro-text">{t("dataops.mapping.subtitle")}</p>
        </div>
        <button
          type="button"
          className="btn btn-sm dark:rounded-lg"
          onClick={() => {
            setBusy(true);
            autoMapHeaders(entityKey, headers)
              .then((response) => setMapping(response?.data?.mapping || {}))
              .catch(() => toast.error(t("dataops.common.error")))
              .finally(() => setBusy(false));
          }}
          disabled={busy}
        >
          <IconWand stroke={iconStroke} size={16} /> {t("dataops.mapping.autoMap")}
        </button>
      </div>

      <Card className="mt-5">
        <p className="text-xs text-restro-text">{t("dataops.mapping.hint")}</p>

        <div className="mt-4 overflow-x-auto">
          <table className="table table-sm w-full border border-restro-border-green">
            <thead>
              <tr>
                <th>{t("dataops.common.column")}</th>
                <th>{t("dataops.mapping.title")}</th>
                <th>{t("dataops.common.type")}</th>
              </tr>
            </thead>
            <tbody>
              {headers.map((header) => (
                <tr key={header}>
                  <td className="font-semibold">{header}</td>
                  <td>
                    <select
                      className="select select-bordered select-sm w-full"
                      value={mapping[header] || ""}
                      onChange={(event) =>
                        setMapping((current) => {
                          const next = { ...current };
                          if (event.target.value) next[header] = event.target.value;
                          else delete next[header];
                          return next;
                        })
                      }
                    >
                      <option value="">{t("dataops.mapping.unmapped")}</option>
                      {fields.map((field) => (
                        <option key={field.field} value={field.field}>
                          {field.label}
                          {field.required ? " *" : ""}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="text-xs text-restro-text">
                    {fields.find((field) => field.field === mapping[header])?.type || "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <p className="mt-3 text-xs text-restro-text">
          {mappedCount} / {headers.length} {t("dataops.mapping.mapped").toLowerCase()}
        </p>
      </Card>

      <div className="mt-6 flex items-center justify-between">
        <button
          type="button"
          className="btn btn-sm dark:rounded-lg"
          onClick={() => navigate(DATAOPS_ROUTES.import)}
        >
          <IconChevronLeft stroke={iconStroke} size={16} /> {t("dataops.common.back")}
        </button>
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
