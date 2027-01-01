import React, { useState } from "react";
import Page from "../../../components/Page";
import { IconRefresh } from "@tabler/icons-react";
import toast from "react-hot-toast";
import { usePlatformTranslation } from "../../../i18n/features/platform";
import { measureStorage, useStorageUsage, setStorageQuota } from "./api";
import { EmptyState, ErrorState, LoadingState, StatCard, formatBytes } from "./StateBlocks";

/**
 * The storage quota of the tenant: the database bytes per table, the file
 * bytes and the quota of the plan.
 */
export default function StorageUsagePage() {
  const { t } = usePlatformTranslation();
  const { data, error, isLoading, mutate } = useStorageUsage();
  const [busy, setBusy] = useState(false);
  const [quota, setQuota] = useState("");

  const measure = async () => {
    setBusy(true);
    try {
      await measureStorage();
      toast.success(t("common.reset"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("common.somethingWentWrong"));
    } finally {
      setBusy(false);
    }
  };

  const saveQuota = async () => {
    const bytes = Number(quota);
    if (!Number.isFinite(bytes) || bytes < 0) {
      toast.error(t("storage.quotaBytes"));
      return;
    }
    setBusy(true);
    try {
      await setStorageQuota({ quotaBytes: bytes });
      toast.success(t("common.save"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("common.somethingWentWrong"));
    } finally {
      setBusy(false);
    }
  };

  if (isLoading) {
    return (
      <Page className="px-8 py-6">
        <LoadingState label={t("common.loading")} />
      </Page>
    );
  }

  if (error) {
    return (
      <Page className="px-8 py-6">
        <ErrorState message={t("common.error")} onRetry={mutate} />
      </Page>
    );
  }

  const byTable = data?.byTable || [];

  return (
    <Page className="px-8 py-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-mealy-text">{t("storage.title")}</h3>
          <p className="mt-1 text-sm text-mealy-gray">{t("storage.subtitle")}</p>
        </div>
        <button
          type="button"
          onClick={measure}
          disabled={busy}
          className="flex items-center gap-1 rounded-lg border border-mealy-border-green px-3 py-2 text-sm text-mealy-text transition hover:bg-mealy-button-hover disabled:opacity-60"
        >
          <IconRefresh size={16} /> {t("storage.measure")}
        </button>
      </div>

      <div className="mt-6 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <StatCard label={t("storage.database")} value={formatBytes(data?.dbBytes)} />
        <StatCard label={t("storage.files")} value={formatBytes(data?.fileBytes)} />
        <StatCard label={t("storage.total")} value={formatBytes(data?.totalBytes)} />
        <StatCard
          label={t("storage.quota")}
          value={formatBytes(data?.quota?.quotaBytes)}
          hint={`${data?.usedPercent ?? 0}% ${t("storage.used")}`}
        />
      </div>

      <div className="mt-8">
        <h4 className="text-lg font-medium text-mealy-text">{t("storage.byTable")}</h4>

        {!byTable.length ? (
          <EmptyState message={t("common.empty")} />
        ) : (
          <div className="mt-4 overflow-x-auto rounded-2xl border border-mealy-border-green">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-mealy-border-green text-mealy-gray">
                <tr>
                  <th className="px-4 py-3 font-medium">{t("storage.table")}</th>
                  <th className="px-4 py-3 font-medium">{t("storage.rows")}</th>
                  <th className="px-4 py-3 font-medium">{t("storage.bytes")}</th>
                </tr>
              </thead>
              <tbody>
                {byTable.map((row) => (
                  <tr key={row.table} className="border-b border-mealy-border-green/40">
                    <td className="px-4 py-2 text-mealy-text">{row.table}</td>
                    <td className="px-4 py-2 text-mealy-gray">{row.rows}</td>
                    <td className="px-4 py-2 text-mealy-gray">{formatBytes(row.bytes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="mt-8 rounded-2xl border border-mealy-border-green p-6">
        <h4 className="text-lg font-medium text-mealy-text">{t("storage.setQuota")}</h4>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="block">
            <span className="text-xs text-mealy-gray">{t("storage.quotaBytes")}</span>
            <input
              type="number"
              value={quota}
              min={0}
              onChange={(event) => setQuota(event.target.value)}
              className="mt-1 w-56 rounded-lg border border-mealy-border-green bg-transparent px-3 py-2 text-sm text-mealy-text"
            />
          </label>
          <button
            type="button"
            onClick={saveQuota}
            disabled={busy}
            className="rounded-lg bg-mealy-green px-4 py-2 text-sm font-medium text-white transition hover:bg-mealy-green-button-hover disabled:opacity-60"
          >
            {t("common.save")}
          </button>
        </div>
      </div>
    </Page>
  );
}
