import React, { useEffect, useState } from "react";
import { clsx } from "clsx";
import { IconCloudOff, IconInfoCircle, IconX } from "@tabler/icons-react";
import { iconStroke } from "../../config/config";
import { useOfflineTranslation } from "../../i18n/features/offline";
import { CONNECTIVITY_STATE } from "../../infrastructure/offline/connectivity";
import { subscribe } from "../../infrastructure/offline/syncService";

/**
 * The banner that tells the cashier what the state of the terminal is.
 *
 * It appears when the terminal is offline or degraded, and it tells how many
 * sales are still waiting for the server.
 *
 * ```jsx
 * <OfflineBanner />
 * ```
 */
export default function OfflineBanner({ className, onSync }) {
  const { t } = useOfflineTranslation();
  const [state, setState] = useState({
    connectivity: CONNECTIVITY_STATE.ONLINE,
    pendingCount: 0,
  });
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => subscribe(setState), []);

  useEffect(() => {
    setDismissed(false);
  }, [state.connectivity]);

  if (state.connectivity === CONNECTIVITY_STATE.ONLINE) return null;
  if (dismissed) return null;

  const offline = state.connectivity === CONNECTIVITY_STATE.OFFLINE;

  return (
    <div
      role="status"
      data-testid="offline-banner"
      className={clsx(
        "flex items-start gap-3 rounded-xl border px-4 py-3 text-sm",
        offline
          ? "border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300"
          : "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300",
        className
      )}
    >
      <span aria-hidden="true" className="mt-0.5">
        {offline ? (
          <IconCloudOff size={18} stroke={iconStroke} />
        ) : (
          <IconInfoCircle size={18} stroke={iconStroke} />
        )}
      </span>

      <div className="min-w-0 flex-1">
        <p className="font-semibold">
          {offline ? t("offline.banner.offline") : t("offline.banner.degraded")}
        </p>
        {state.pendingCount > 0 ? (
          <p className="mt-0.5 text-xs opacity-80">
            {t("offline.banner.pending", { count: state.pendingCount })}
          </p>
        ) : null}
        <p className="mt-0.5 text-xs opacity-80">{t("offline.banner.offlineRefused")}</p>
      </div>

      {onSync ? (
        <button
          type="button"
          onClick={onSync}
          className="self-center rounded-lg border border-current px-2.5 py-1 text-xs font-semibold"
        >
          {t("offline.status.syncNow")}
        </button>
      ) : null}

      <button
        type="button"
        onClick={() => setDismissed(true)}
        aria-label={t("offline.banner.dismiss")}
        className="self-center opacity-60 transition hover:opacity-100"
      >
        <IconX size={16} stroke={iconStroke} />
      </button>
    </div>
  );
}
