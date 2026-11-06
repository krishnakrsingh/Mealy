import React, { useCallback, useEffect, useState } from "react";
import { clsx } from "clsx";
import toast from "react-hot-toast";
import { IconAlertTriangle, IconLoader2, IconRefresh, IconTrash } from "@tabler/icons-react";
import { iconStroke } from "../../config/config";
import { useOfflineTranslation } from "../../i18n/features/offline";
import Modal from "../ui/Modal";
import { discardConflict, retryConflict } from "../../infrastructure/offline/syncService";
import posStore from "../../infrastructure/offline/posStore";

/**
 * The human readable explanation of a conflict code.
 * @param {string} code
 * @returns {string} the translation key
 */
function conflictKey(code) {
  switch (code) {
    case "NOT_OWNER":
      return "offline.conflict.notOwner";
    case "OWNER_FRESH":
      return "offline.conflict.ownerFresh";
    case "VERSION_CONFLICT":
      return "offline.conflict.versionConflict";
    case "FINANCIAL_OPERATION_IMMUTABLE":
      return "offline.conflict.financialImmutable";
    case "OFFLINE_NON_CASH_PAYMENT":
      return "offline.conflict.offlineNonCash";
    default:
      return "offline.conflict.unknown";
  }
}

/**
 * The conflict dialog.
 *
 * It lists the conflicts the server refused and lets the operator decide,
 * **per order**, what happens to the change of this terminal: retry it or
 * discard it.
 *
 * ```jsx
 * <ConflictDialog open={open} onClose={close} />
 * ```
 */
export default function ConflictDialog({ open, onClose }) {
  const { t } = useOfflineTranslation();
  const [conflicts, setConflicts] = useState([]);
  const [busy, setBusy] = useState(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await posStore.getOpenConflicts();
      setConflicts(Array.isArray(rows) ? rows : []);
    } catch (error) {
      toast.error(t("offline.status.loadError"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (open) load();
  }, [open, load]);

  const handleRetry = useCallback(
    async (operationId) => {
      setBusy(operationId);
      try {
        await retryConflict(operationId);
        toast.success(t("offline.conflict.retryDone"));
        await load();
      } catch (error) {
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
      } catch (error) {
        toast.error(t("offline.conflict.discardFailed"));
      } finally {
        setBusy(null);
      }
    },
    [load, t]
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("offline.conflict.title")}
      description={t("offline.conflict.subtitle")}
      size="lg"
    >
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-8 text-sm text-restro-text">
          <IconLoader2 size={18} stroke={iconStroke} className="animate-spin" />
          <span>â€¦</span>
        </div>
      ) : conflicts.length === 0 ? (
        <div className="py-10 text-center text-sm text-restro-text">
          {t("offline.conflict.empty")}
        </div>
      ) : (
        <ul className="space-y-3">
          {conflicts.map((conflict) => {
            const working = busy === conflict.operation_id;
            return (
              <li
                key={conflict.operation_id}
                className="rounded-xl border border-restro-border-green bg-background p-4"
              >
                <div className="flex items-start gap-3">
                  <span className="mt-0.5 text-amber-500">
                    <IconAlertTriangle size={18} stroke={iconStroke} />
                  </span>

                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-foreground">
                      {t(conflictKey(conflict.code))}
                    </p>
                    <p className="mt-1 text-xs text-restro-text">{conflict.message}</p>

                    <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-restro-text">
                      <div>
                        <dt className="font-semibold">{t("offline.conflict.code")}</dt>
                        <dd>{conflict.code}</dd>
                      </div>
                      {conflict.order_id ? (
                        <div>
                          <dt className="font-semibold">{t("offline.conflict.order")}</dt>
                          <dd>#{conflict.order_id}</dd>
                        </div>
                      ) : null}
                      <div>
                        <dt className="font-semibold">{t("offline.conflict.terminal")}</dt>
                        <dd className="truncate">{conflict.terminal_id || "â€”"}</dd>
                      </div>
                      <div>
                        <dt className="font-semibold">{t("offline.conflict.raised")}</dt>
                        <dd>
                          {conflict.created_at
                            ? new Date(conflict.created_at).toLocaleString()
                            : "â€”"}
                        </dd>
                      </div>
                    </dl>
                  </div>
                </div>

                <div className="mt-3 flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={working}
                    onClick={() => handleDiscard(conflict.operation_id)}
                    className={clsx(
                      "inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-1.5",
                      "text-xs font-semibold text-red-500 transition hover:bg-red-50 disabled:opacity-60",
                      "dark:border-red-900 dark:hover:bg-red-950/30"
                    )}
                  >
                    <IconTrash size={14} stroke={iconStroke} />
                    {working ? t("offline.conflict.discarding") : t("offline.conflict.discard")}
                  </button>
                  <button
                    type="button"
                    disabled={working}
                    onClick={() => handleRetry(conflict.operation_id)}
                    className={clsx(
                      "inline-flex items-center gap-1.5 rounded-lg bg-restro-green px-3 py-1.5",
                      "text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-60"
                    )}
                  >
                    <IconRefresh size={14} stroke={iconStroke} />
                    {working ? t("offline.conflict.retrying") : t("offline.conflict.retry")}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Modal>
  );
}


