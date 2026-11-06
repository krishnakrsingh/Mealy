import React, { useCallback, useEffect, useState } from "react";
import { IconAlertTriangle } from "@tabler/icons-react";
import toast from "react-hot-toast";
import PageHeader from "../../../components/ui/PageHeader";
import { EmptyState, ErrorState, LoadingState } from "../../../components/ui/States";
import ConflictDialog from "../../../components/sync/ConflictDialog";
import { useOfflineTranslation } from "../../../i18n/features/offline";
import {
  discardConflict,
  getOpenConflicts,
  retryConflict,
  subscribe,
} from "../../../infrastructure/offline/syncService";

/**
 * The queue of the conflicts the server refused.
 *
 * Every conflict is a change of ONE order that two terminals made. The
 * operator decides per conflict: retry it (with the fresh version of the
 * order) or discard it.
 */
export default function ConflictQueuePage() {
  const { t } = useOfflineTranslation();
  const [conflicts, setConflicts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const rows = await getOpenConflicts();
      setConflicts(Array.isArray(rows) ? rows : []);
    } catch (loadError) {
      setError(loadError?.message || t("offline.status.loadError"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => subscribe(() => load()), [load]);

  const handleRetry = useCallback(
    async (operationId) => {
      setBusy(operationId);
      try {
        await retryConflict(operationId);
        toast.success(t("offline.conflict.retryDone"));
        await load();
      } catch (retryError) {
        toast.error(t("offline.conflict.retryFailed"));
      } finally {
        setBusy(null);
      }
    },
    [load, t]
  );

  const handleDiscard = useCallback(
    async (operationId) => {
      setBusy(operationId);
      try {
        await discardConflict(operationId);
        toast.success(t("offline.conflict.discardDone"));
        await load();
      } catch (discardError) {
        toast.error(t("offline.conflict.discardFailed"));
      } finally {
        setBusy(null);
      }
    },
    [load, t]
  );

  return (
    <div className="p-4 md:p-6">
      <PageHeader
        icon={<IconAlertTriangle size={20} />}
        title={t("offline.conflict.title")}
        description={t("offline.conflict.subtitle")}
        actions={
          <button
            type="button"
            onClick={() => setDialogOpen(true)}
            className="rounded-lg border border-restro-border-green bg-background px-3 py-1.5 text-sm font-semibold text-restro-text transition hover:border-restro-green"
          >
            {t("offline.conflict.title")}
          </button>
        }
      />

      {loading ? <LoadingState /> : null}

      {!loading && error ? (
        <ErrorState
          title={t("offline.status.loadError")}
          description={error}
          onRetry={load}
          retryLabel={t("offline.status.syncNow")}
        />
      ) : null}

      {!loading && !error && conflicts.length === 0 ? (
        <EmptyState title={t("offline.conflict.empty")} />
      ) : null}

      {!loading && !error && conflicts.length > 0 ? (
        <ul className="space-y-3">
          {conflicts.map((conflict) => (
            <li
              key={conflict.operation_id}
              className="flex flex-col gap-3 rounded-2xl border border-restro-border-green bg-background p-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <p className="text-sm font-semibold text-foreground">{conflict.code}</p>
                <p className="mt-1 text-xs text-restro-text">{conflict.message}</p>
                <p className="mt-1 text-xs text-restro-text">
                  {t("offline.conflict.order")}: {conflict.order_id ?? "—"} ·{" "}
                  {t("offline.conflict.terminal")}: {conflict.terminal_id || "—"}
                </p>
              </div>

              <div className="flex shrink-0 gap-2">
                <button
                  type="button"
                  disabled={busy === conflict.operation_id}
                  onClick={() => handleDiscard(conflict.operation_id)}
                  className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-500 transition hover:bg-red-50 disabled:opacity-60 dark:border-red-900 dark:hover:bg-red-950/30"
                >
                  {t("offline.conflict.discard")}
                </button>
                <button
                  type="button"
                  disabled={busy === conflict.operation_id}
                  onClick={() => handleRetry(conflict.operation_id)}
                  className="rounded-lg bg-restro-green px-3 py-1.5 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-60"
                >
                  {t("offline.conflict.retry")}
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      <ConflictDialog open={dialogOpen} onClose={() => setDialogOpen(false)} />
    </div>
  );
}
