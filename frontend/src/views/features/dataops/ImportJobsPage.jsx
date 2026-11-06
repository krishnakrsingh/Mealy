import React from "react";
import Page from "../../../components/Page";
import toast from "react-hot-toast";
import { useNavigate } from "react-router-dom";
import { IconPlayerPlay } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useDataOpsTranslation } from "../../../i18n/features/dataops";
import { runImportJob, useImportJobs } from "./api";
import { Card, EmptyState, ErrorState, LoadingState, SimpleTable, StatusBadge } from "./ui";
import { DATAOPS_ROUTES } from "./routes";

export default function ImportJobsPage() {
  const { t } = useDataOpsTranslation();
  const navigate = useNavigate();

  const { data: jobs, error, isLoading, mutate } = useImportJobs({ limit: 50 });

  const handleRun = async (id) => {
    try {
      await runImportJob(id);
      await mutate();
      toast.success(t("dataops.jobs.ran"));
    } catch (requestError) {
      console.error(requestError);
      toast.error(requestError?.response?.data?.message || t("dataops.common.error"));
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

  const columns = [
    { key: "id", label: "#" },
    { key: "entity", label: t("dataops.import.entities") },
    { key: "file_name", label: t("dataops.common.name") },
    { key: "status", label: t("dataops.jobs.status"), render: (row) => <StatusBadge value={row.status} /> },
    { key: "total_rows", label: t("dataops.jobs.total") },
    { key: "created_rows", label: t("dataops.jobs.created") },
    { key: "updated_rows", label: t("dataops.jobs.updated") },
    { key: "skipped_rows", label: t("dataops.jobs.skipped") },
    { key: "error_rows", label: t("dataops.jobs.errors") },
    {
      key: "actions",
      label: t("dataops.common.actions"),
      render: (row) =>
        row.status === "pending" ? (
          <button
            type="button"
            className="btn btn-xs bg-restro-green text-white hover:bg-restro-green-dark"
            onClick={() => handleRun(row.id)}
          >
            <IconPlayerPlay stroke={iconStroke} size={14} /> {t("dataops.jobs.run")}
          </button>
        ) : (
          "—"
        ),
    },
  ];

  return (
    <Page>
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-xl font-bold text-foreground">{t("dataops.jobs.title")}</h1>
          <p className="mt-1 text-sm text-restro-text">{t("dataops.jobs.subtitle")}</p>
        </div>
        <button
          type="button"
          className="btn btn-sm dark:rounded-lg"
          onClick={() => navigate(DATAOPS_ROUTES.import)}
        >
          {t("dataops.import.title")}
        </button>
      </div>

      <Card className="mt-5">
        {jobs.length ? (
          <SimpleTable columns={columns} rows={jobs} />
        ) : (
          <EmptyState message={t("dataops.common.empty")} />
        )}
      </Card>
    </Page>
  );
}
