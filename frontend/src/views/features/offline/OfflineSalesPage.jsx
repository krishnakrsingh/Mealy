import React, { useCallback, useEffect, useState } from "react";
import { IconReceipt } from "@tabler/icons-react";
import PageHeader from "../../../components/ui/PageHeader";
import { EmptyState, ErrorState, LoadingState } from "../../../components/ui/States";
import { useOfflineTranslation } from "../../../i18n/features/offline";
import { listOfflineSales } from "../../../infrastructure/offline/offlineSale";

/**
 * The sales this terminal took while it was offline.
 *
 * The list is read from the local store, so it works without a network.
 */
export default function OfflineSalesPage() {
  const { t } = useOfflineTranslation();
  const [sales, setSales] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const rows = await listOfflineSales();
      setSales(Array.isArray(rows) ? rows : []);
    } catch (loadError) {
      setError(loadError?.message || t("offline.sales.loadError"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  const statusLabel = (status) => {
    switch (status) {
      case "synced":
        return t("offline.sales.syncedStatus");
      case "failed":
        return t("offline.sales.failed");
      case "conflict":
        return t("offline.sales.conflict");
      case "discarded":
        return t("offline.sales.discarded");
      default:
        return t("offline.sales.pending");
    }
  };

  return (
    <div className="p-4 md:p-6">
      <PageHeader
        icon={<IconReceipt size={20} />}
        title={t("offline.sales.title")}
        description={t("offline.sales.subtitle")}
      />

      {loading ? <LoadingState /> : null}

      {!loading && error ? (
        <ErrorState
          title={t("offline.sales.loadError")}
          description={error}
          onRetry={load}
          retryLabel={t("offline.status.syncNow")}
        />
      ) : null}

      {!loading && !error && sales.length === 0 ? (
        <EmptyState title={t("offline.sales.empty")} description={t("offline.sales.cashOnly")} />
      ) : null}

      {!loading && !error && sales.length > 0 ? (
        <div className="overflow-x-auto rounded-2xl border border-restro-border-green bg-background">
          <table className="table table-sm">
            <thead>
              <tr>
                <th>{t("offline.sales.localId")}</th>
                <th>{t("offline.sales.total")}</th>
                <th>{t("offline.sales.status")}</th>
                <th>{t("offline.sales.created")}</th>
                <th>{t("offline.sales.synced")}</th>
              </tr>
            </thead>
            <tbody>
              {sales.map((sale) => (
                <tr key={sale.local_id}>
                  <td className="font-mono text-xs">{sale.client_request_id || sale.local_id}</td>
                  <td className="font-semibold">
                    {((Number(sale.total_minor) || 0) / 100).toFixed(2)}
                  </td>
                  <td>{statusLabel(sale.status)}</td>
                  <td>{sale.created_at ? new Date(sale.created_at).toLocaleString() : "—"}</td>
                  <td>{sale.synced_at ? new Date(sale.synced_at).toLocaleString() : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
