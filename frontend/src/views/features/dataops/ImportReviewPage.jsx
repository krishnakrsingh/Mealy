import React, { useEffect, useMemo, useState } from "react";
import Page from "../../../components/Page";
import toast from "react-hot-toast";
import { useLocation, useNavigate } from "react-router-dom";
import { IconChevronLeft, IconClock, IconDownload } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useDataOpsTranslation } from "../../../i18n/features/dataops";
import { previewImport, createImportJob, runImport } from "./api";
import { Card, EmptyState, ErrorState, LoadingState, SimpleTable, StatusBadge } from "./ui";
import { DATAOPS_ROUTES } from "./routes";

export default function ImportReviewPage() {
  const { t } = useDataOpsTranslation();
  const navigate = useNavigate();
  const location = useLocation();

  const state = location.state || {};
  const entityKey = state.entity || "";

  const [review, setReview] = useState(null);
  const [outcome, setOutcome] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(Boolean(entityKey));
  const [running, setRunning] = useState(false);

  const payload = useMemo(
    () => ({
      entity: entityKey,
      mode: state.mode || "upsert",
      headers: state.headers || [],
      rows: state.rows || [],
      mapping: state.mapping || {},
    }),
    [entityKey, state.mode, state.headers, state.rows, state.mapping]
  );

  useEffect(() => {
    if (!entityKey) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    previewImport(payload)
      .then((response) => {
        if (cancelled) return;
        setReview(response?.data || null);
      })
      .catch((requestError) => {
        if (cancelled) return;
        console.error(requestError);
        setError(requestError);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [entityKey, payload]);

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

  if (loading) return <LoadingState label={t("dataops.common.loading")} />;
  if (error) {
    return (
      <ErrorState
        message={error?.response?.data?.message || t("dataops.common.error")}
        onRetry={() => window.location.reload()}
      />
    );
  }

  const summary = review?.summary || {};
  const rows = review?.rows || [];

  const handleImport = async () => {
    setRunning(true);
    try {
      const response = await runImport(payload);
      setOutcome(response?.data?.outcome || null);
      toast.success(t("dataops.review.done"));
    } catch (requestError) {
      console.error(requestError);
      toast.error(requestError?.response?.data?.message || t("dataops.common.error"));
    } finally {
      setRunning(false);
    }
  };

  const handleQueue = async () => {
    setRunning(true);
    try {
      await createImportJob(payload);
      toast.success(t("dataops.import.queued"));
      navigate(DATAOPS_ROUTES.importJobs);
    } catch (requestError) {
      console.error(requestError);
      toast.error(requestError?.response?.data?.message || t("dataops.common.error"));
    } finally {
      setRunning(false);
    }
  };

  const columns = [
    {
      key: "index",
      label: t("dataops.common.row"),
      render: (row) => row.index,
    },
    {
      key: "status",
      label: t("dataops.common.status"),
      render: (row) => <StatusBadge value={row.status} />,
    },
    {
      key: "values",
      label: t("dataops.common.value"),
      render: (row) =>
        Object.entries(row.values || {})
          .map(([field, value]) => `${field}: ${value ?? ""}`)
          .join(", ") || "—",
    },
    {
      key: "errors",
      label: t("dataops.review.reason"),
      render: (row) =>
        row.errors.length
          ? row.errors.map((error) => `${error.field}: ${error.message}`).join("; ")
          : row.warnings.length
            ? row.warnings.map((warning) => `${warning.field}: ${warning.message}`).join("; ")
            : "—",
    },
  ];

  return (
    <Page>
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-xl font-bold text-foreground">{t("dataops.review.title")}</h1>
          <p className="mt-1 text-sm text-restro-text">{t("dataops.review.subtitle")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-sm dark:rounded-lg"
            onClick={handleQueue}
            disabled={running}
          >
            <IconClock stroke={iconStroke} size={16} /> {t("dataops.import.queue")}
          </button>
          <button
            type="button"
            className="btn btn-sm bg-restro-green text-white hover:bg-restro-green-dark"
            onClick={handleImport}
            disabled={running || !summary.importable}
          >
            <IconImport stroke={iconStroke} size={16} />
            {running ? t("dataops.common.loading") : t("dataops.review.importNow")}
          </button>
        </div>
      </div>

      <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card title={t("dataops.review.valid")}>
          <p className="text-2xl font-bold text-emerald-700">{summary.valid || 0}</p>
        </Card>
        <Card title={t("dataops.review.warning")}>
          <p className="text-2xl font-bold text-amber-700">{summary.warnings || 0}</p>
        </Card>
        <Card title={t("dataops.review.error")}>
          <p className="text-2xl font-bold text-red-700">{summary.errors || 0}</p>
        </Card>
        <Card title={t("dataops.review.importable")}>
          <p className="text-2xl font-bold text-foreground">{summary.importable || 0}</p>
        </Card>
      </div>

      {outcome && (
        <Card className="mt-4" title={t("dataops.review.summary")}>
          <div className="flex flex-wrap gap-3 text-sm">
            <span className="text-emerald-700">
              {t("dataops.review.created")}: {outcome.created}
            </span>
            <span className="text-sky-700">
              {t("dataops.review.updated")}: {outcome.updated}
            </span>
            <span className="text-restro-text">
              {t("dataops.review.skipped")}: {outcome.skipped}
            </span>
            <span className="text-red-700">
              {t("dataops.review.failed")}: {outcome.failed}
            </span>
          </div>
        </Card>
      )}

      <Card className="mt-4">
        <SimpleTable columns={columns} rows={rows} emptyMessage={t("dataops.common.empty")} />
      </Card>

      <div className="mt-6 flex items-center justify-between">
        <button
          type="button"
          className="btn btn-sm dark:rounded-lg"
          onClick={() => navigate(DATAOPS_ROUTES.importMapping, { state })}
        >
          <IconChevronLeft stroke={iconStroke} size={16} /> {t("dataops.common.back")}
        </button>
        <a
          className="btn btn-sm dark:rounded-lg"
          href={DATAOPS_ROUTES.importJobs}
          onClick={(event) => {
            event.preventDefault();
            navigate(DATAOPS_ROUTES.importJobs);
          }}
        >
          <IconDownload stroke={iconStroke} size={16} /> {t("dataops.jobs.title")}
        </a>
      </div>
    </Page>
  );
}
