import React, { useCallback, useEffect, useState } from "react";
import { IconCloudCheck } from "@tabler/icons-react";
import toast from "react-hot-toast";
import PageHeader from "../../../components/ui/PageHeader";
import { EmptyState, ErrorState, LoadingState } from "../../../components/ui/States";
import SyncStatusIndicator from "../../../components/sync/SyncStatusIndicator";
import { useOfflineTranslation } from "../../../i18n/features/offline";
import {
  getState,
  hydrateSnapshot,
  refreshConnectivity,
  subscribe,
  syncNow,
} from "../../../infrastructure/offline/syncService";
import { CONNECTIVITY_STATE } from "../../../infrastructure/offline/connectivity";

/**
 * The sync status of the terminal.
 *
 * It shows the connectivity state, the counters of the outbox, the last
 * successful sync and offers the manual "Sync now" and "Reload the cache".
 */
export default function SyncStatusPage() {
  const { t } = useOfflineTranslation();
  const [state, setState] = useState(getState());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => subscribe(setState), []);

  const handleSync = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      await syncNow();
      toast.success(t("offline.status.refreshed"));
    } catch (syncError) {
      setError(syncError?.message || t("offline.status.loadError"));
    } finally {
      setBusy(false);
    }
  }, [t]);

  const handleReload = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      await hydrateSnapshot();
      toast.success(t("offline.status.reloadDone"));
    } catch (reloadError) {
      setError(reloadError?.message || t("offline.status.loadError"));
    } finally {
      setBusy(false);
    }
  }, [t]);

  const handleProbe = useCallback(async () => {
    setBusy(true);
    try {
      await refreshConnectivity();
    } finally {
      setBusy(false);
    }
  }, []);

  const connectivityLabel = {
    [CONNECTIVITY_STATE.ONLINE]: t("offline.status.online"),
    [CONNECTIVITY_STATE.DEGRADED]: t("offline.status.degraded"),
    [CONNECTIVITY_STATE.OFFLINE]: t("offline.status.offline"),
  }[state.connectivity] || t("offline.status.connecting");

  const rows = [
    { label: t("offline.status.terminal"), value: state.terminalId || t("offline.status.noTerminal") },
    { label: t("offline.status.pending"), value: String(state.pendingCount) },
    { label: t("offline.status.failed"), value: String(state.failedCount) },
    { label: t("offline.status.conflicts"), value: String(state.conflictCount) },
    {
      label: t("offline.status.lastSynced"),
      value: state.lastSyncedAt ? new Date(state.lastSyncedAt).toLocaleString() : t("offline.status.never"),
    },
  ];

  return (
    <div className="p-4 md:p-6">
      <PageHeader
        icon={<IconCloudCheck size={20} />}
        title={t("offline.status.title")}
        description={t("offline.status.subtitle")}
        actions={
          <>
            <SyncStatusIndicator showCounts={false} />
            <button
              type="button"
              onClick={handleSync}
              disabled={busy}
              className="rounded-lg border border-restro-border-green bg-background px-3 py-1.5 text-sm font-semibold text-restro-text transition hover:border-restro-green disabled:opacity-60"
            >
              {busy ? t("offline.status.syncing_now") : t("offline.status.syncNow")}
            </button>
          </>
        }
      />

      {error ? (
        <div className="mb-4">
          <ErrorState title={t("offline.status.loadError")} description={error} />
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-2xl border border-restro-border-green bg-background p-5">
          <h2 className="text-sm font-bold uppercase tracking-wider text-restro-text">
            {connectivityLabel}
          </h2>
          <dl className="mt-4 space-y-3">
            {rows.map((row) => (
              <div key={row.label} className="flex items-center justify-between gap-4">
                <dt className="text-sm text-restro-text">{row.label}</dt>
                <dd className="truncate text-sm font-semibold text-foreground">{row.value}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="rounded-2xl border border-restro-border-green bg-background p-5">
          <h2 className="text-sm font-bold uppercase tracking-wider text-restro-text">
            {t("offline.status.reload")}
          </h2>
          <p className="mt-2 text-sm text-restro-text">{t("offline.status.reloadHint")}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleReload}
              disabled={busy}
              className="rounded-lg bg-restro-green px-3 py-1.5 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-60"
            >
              {t("offline.status.reload")}
            </button>
            <button
              type="button"
              onClick={handleProbe}
              disabled={busy}
              className="rounded-lg border border-restro-border-green bg-background px-3 py-1.5 text-sm font-semibold text-restro-text transition hover:border-restro-green disabled:opacity-60"
            >
              {t("offline.status.connecting")}
            </button>
          </div>
        </section>
      </div>

      {state.conflictCount === 0 && state.pendingCount === 0 && !error ? (
        <div className="mt-4">
          <EmptyState title={t("offline.status.empty")} />
        </div>
      ) : null}
    </div>
  );
}
