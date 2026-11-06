import React, { useState } from "react";
import Page from "../../../components/Page";
import toast from "react-hot-toast";
import { IconArchive, IconDownload, IconTrash } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useDataOpsTranslation } from "../../../i18n/features/dataops";
import {
  archiveTenant,
  exportTenantData,
  purgeTenant,
  unarchiveTenant,
  usePurgePlan,
  useTenantDataStatus,
} from "./api";
import { Card, ErrorState, formatBytes, LoadingState, SimpleTable, StatusBadge } from "./ui";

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

export default function TenantDataPage() {
  const { t } = useDataOpsTranslation();

  const { data: status, error, isLoading, mutate } = useTenantDataStatus();
  const { data: plan, mutate: reloadPlan } = usePurgePlan();

  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);

  if (isLoading) return <LoadingState label={t("dataops.common.loading")} />;
  if (error) {
    return (
      <ErrorState
        message={t("dataops.common.loadingError")}
        onRetry={() => window.location.reload()}
      />
    );
  }

  const tenantName = status?.tenant?.name || "";

  const handleExport = async () => {
    setBusy(true);
    try {
      const response = await exportTenantData();
      saveBlob(response.data, `tenant-${tenantName || "export"}.json`);
      toast.success(t("dataops.tenant.exported"));
    } catch (requestError) {
      console.error(requestError);
      toast.error(requestError?.response?.data?.message || t("dataops.common.error"));
    } finally {
      setBusy(false);
    }
  };

  const handleArchive = async (archived) => {
    setBusy(true);
    try {
      if (archived) await archiveTenant();
      else await unarchiveTenant();
      await mutate();
      toast.success(archived ? t("dataops.tenant.archived") : t("dataops.tenant.unarchived"));
    } catch (requestError) {
      console.error(requestError);
      toast.error(requestError?.response?.data?.message || t("dataops.common.error"));
    } finally {
      setBusy(false);
    }
  };

  const handlePurge = async () => {
    setBusy(true);
    try {
      await purgeTenant(confirmation);
      toast.success(t("dataops.tenant.purgeDone"));
      setConfirmation("");
      await reloadPlan();
      await mutate();
    } catch (requestError) {
      console.error(requestError);
      toast.error(requestError?.response?.data?.message || t("dataops.common.error"));
    } finally {
      setBusy(false);
    }
  };

  const planColumns = [
    { key: "label", label: t("dataops.tenant.tables") },
    { key: "table", label: "table" },
    { key: "rows", label: t("dataops.common.rows") },
  ];

  return (
    <Page>
      <h1 className="text-xl font-bold text-foreground">{t("dataops.tenant.title")}</h1>
      <p className="mt-1 text-sm text-restro-text">{t("dataops.tenant.subtitle")}</p>

      <Card className="mt-5" title={t("dataops.tenant.status")}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <p className="text-xs text-restro-text">{t("dataops.common.name")}</p>
            <p className="font-semibold text-foreground">{tenantName || "—"}</p>
          </div>
          <div>
            <p className="text-xs text-restro-text">{t("dataops.tenant.tables")}</p>
            <p className="font-semibold text-foreground">{status?.tables ?? 0}</p>
          </div>
          <div>
            <p className="text-xs text-restro-text">{t("dataops.files.usage")}</p>
            <p className="font-semibold text-foreground">
              {formatBytes(status?.storage?.bytes || 0)}
            </p>
          </div>
          <div>
            <p className="text-xs text-restro-text">{t("dataops.common.status")}</p>
            <StatusBadge
              value={status?.archived ? t("dataops.tenant.archivedBadge") : t("dataops.common.active")}
            />
          </div>
        </div>
      </Card>

      <Card className="mt-4" title={t("dataops.tenant.export")} subtitle={t("dataops.tenant.exportHint")}>
        <button
          type="button"
          className="btn btn-sm bg-restro-green text-white hover:bg-restro-green-dark"
          onClick={handleExport}
          disabled={busy}
        >
          <IconDownload stroke={iconStroke} size={16} /> {t("dataops.tenant.export")}
        </button>
      </Card>

      <Card className="mt-4" title={t("dataops.tenant.archive")} subtitle={t("dataops.tenant.archiveHint")}>
        <button
          type="button"
          className="btn btn-sm dark:rounded-lg"
          onClick={() => handleArchive(!status?.archived)}
          disabled={busy}
        >
          <IconArchive stroke={iconStroke} size={16} />
          {status?.archived ? t("dataops.tenant.unarchive") : t("dataops.tenant.archive")}
        </button>
      </Card>

      <Card className="mt-4" title={t("dataops.tenant.purge")} subtitle={t("dataops.tenant.purgeHint")}>
        <div className="rounded-xl border border-red-200 bg-red-50 p-4">
          <p className="text-sm font-semibold text-red-700">{t("dataops.tenant.purgePlan")}</p>

          {plan ? (
            <>
              <p className="mt-1 text-xs text-red-700">{t("dataops.tenant.purgePlanHint")}</p>
              <div className="mt-3 grid gap-2 text-sm text-red-700 sm:grid-cols-3">
                <span>
                  {t("dataops.tenant.totalRows")}: <b>{plan.totalRows}</b>
                </span>
                <span>
                  {t("dataops.tenant.tables")}: <b>{plan.tables.length}</b>
                </span>
                <span>
                  {t("dataops.tenant.files")}: <b>{plan.files?.count || 0}</b>
                </span>
              </div>

              <div className="mt-3 max-h-64 overflow-y-auto rounded-lg bg-white">
                <SimpleTable columns={planColumns} rows={plan.tables} />
              </div>
            </>
          ) : (
            <p className="mt-1 text-xs text-red-700">{t("dataops.common.loading")}</p>
          )}

          <label className="mt-4 block">
            <span className="mb-1 block text-xs font-semibold text-red-700">
              {t("dataops.tenant.confirmLabel")}
            </span>
            <input
              type="text"
              className="input input-bordered input-sm w-full"
              value={confirmation}
              placeholder={tenantName}
              onChange={(event) => setConfirmation(event.target.value)}
            />
            <span className="mt-1 block text-[11px] text-red-700">
              {t("dataops.tenant.confirmHint", { name: tenantName })}
            </span>
          </label>

          <button
            type="button"
            className="btn btn-sm mt-3 bg-red-600 text-white hover:bg-red-700"
            onClick={handlePurge}
            disabled={busy || !confirmation || confirmation !== tenantName}
          >
            <IconTrash stroke={iconStroke} size={16} /> {t("dataops.tenant.purge")}
          </button>
        </div>
      </Card>
    </Page>
  );
}
