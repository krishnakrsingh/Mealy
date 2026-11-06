import React, { useCallback, useEffect, useState } from "react";
import { clsx } from "clsx";
import {
  IconAlertTriangle,
  IconCloudCheck,
  IconCloudOff,
  IconCloudUpload,
  IconLoader2,
  IconRefresh,
} from "@tabler/icons-react";
import { iconStroke } from "../../config/config";
import { useOfflineTranslation } from "../../i18n/features/offline";
import { CONNECTIVITY_STATE } from "../../infrastructure/offline/connectivity";
import { subscribe, syncNow } from "../../infrastructure/offline/syncService";

/**
 * The state of a connectivity / phase pair.
 * @param {string} connectivity
 * @param {string} phase
 * @returns {{tone:string, label:string, Icon:any}}
 */
function visualState(connectivity, phase) {
  if (connectivity === CONNECTIVITY_STATE.OFFLINE) {
    return { tone: "error", label: "offline", Icon: IconCloudOff };
  }
  if (connectivity === CONNECTIVITY_STATE.DEGRADED) {
    return { tone: "warning", label: "degraded", Icon: IconCloudUpload };
  }
  if (phase === "syncing" || phase === "probing") {
    return { tone: "info", label: "syncing", Icon: IconLoader2 };
  }
  if (phase === "conflict") {
    return { tone: "warning", label: "conflict", Icon: IconAlertTriangle };
  }
  return { tone: "success", label: "idle", Icon: IconCloudCheck };
}

const TONE_CLASSES = {
  success: "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/30 dark:text-emerald-400",
  info: "bg-sky-50 text-sky-600 dark:bg-sky-950/30 dark:text-sky-400",
  warning: "bg-amber-50 text-amber-600 dark:bg-amber-950/30 dark:text-amber-400",
  error: "bg-red-50 text-red-500 dark:bg-red-950/30 dark:text-red-400",
};

/**
 * The sync badge of the terminal.
 *
 * It shows the connectivity state, how many sales are waiting to be sent,
 * how many failed and how many conflicts need a decision, and it offers the
 * manual "Sync now".
 *
 * ```jsx
 * <SyncStatusIndicator />
 * ```
 */
export default function SyncStatusIndicator({ className, showCounts = true, onOpenConflicts }) {
  const { t } = useOfflineTranslation();
  const [state, setState] = useState({
    phase: "idle",
    connectivity: CONNECTIVITY_STATE.ONLINE,
    pendingCount: 0,
    failedCount: 0,
    conflictCount: 0,
    lastSyncedAt: null,
  });
  const [busy, setBusy] = useState(false);

  useEffect(() => subscribe(setState), []);

  const handleSync = useCallback(async () => {
    setBusy(true);
    try {
      await syncNow();
    } finally {
      setBusy(false);
    }
  }, []);

  const { tone, label, Icon } = visualState(state.connectivity, state.phase);
  const labelKey = {
    offline: "offline.status.offline",
    degraded: "offline.status.degraded",
    syncing: "offline.status.syncing",
    conflict: "offline.status.conflict",
    idle: "offline.status.idle",
  }[label];

  return (
    <div className={clsx("flex items-center gap-2", className)} data-testid="sync-status-indicator">
      <span
        className={clsx(
          "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold",
          TONE_CLASSES[tone]
        )}
        title={t(labelKey)}
      >
        <Icon
          size={14}
          stroke={iconStroke}
          className={clsx(label === "syncing" && "animate-spin")}
          aria-hidden="true"
        />
        <span>{t(labelKey)}</span>
      </span>

      {showCounts && state.pendingCount > 0 ? (
        <span className="rounded-full bg-restro-bg-gray px-2 py-1 text-xs font-semibold text-restro-text">
          {t("offline.status.pending")}: {state.pendingCount}
        </span>
      ) : null}

      {showCounts && state.failedCount > 0 ? (
        <span className="rounded-full bg-red-50 px-2 py-1 text-xs font-semibold text-red-500 dark:bg-red-950/30">
          {t("offline.status.failed")}: {state.failedCount}
        </span>
      ) : null}

      {showCounts && state.conflictCount > 0 ? (
        <button
          type="button"
          onClick={onOpenConflicts}
          className="rounded-full bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-600 dark:bg-amber-950/30 dark:text-amber-400"
        >
          {t("offline.status.conflicts")}: {state.conflictCount}
        </button>
      ) : null}

      <button
        type="button"
        onClick={handleSync}
        disabled={busy}
        className="inline-flex items-center gap-1 rounded-full border border-restro-border-green bg-background px-2.5 py-1 text-xs font-semibold text-restro-text transition hover:border-restro-green disabled:opacity-60"
      >
        <IconRefresh size={13} stroke={iconStroke} className={clsx(busy && "animate-spin")} aria-hidden="true" />
        <span>{busy ? t("offline.status.syncing_now") : t("offline.status.syncNow")}</span>
      </button>
    </div>
  );
}
