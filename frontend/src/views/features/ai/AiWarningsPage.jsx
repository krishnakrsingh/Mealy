import React, { useState } from "react";
import Page from "../../../components/Page";
import toast from "react-hot-toast";
import { IconAlertTriangle, IconCheck, IconRefresh, IconScan } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useAiTranslation } from "../../../i18n/features/ai";
import {
  acknowledgeAiWarning,
  errorMessage,
  scanAiAnomalies,
  useAiAnomalies,
  useAiWarnings,
} from "./api";
import { Card, EmptyState, ErrorState, LoadingState, SimpleTable, StatusBadge } from "./ui";

export default function AiWarningsPage() {
  const { t } = useAiTranslation();
  const [acknowledged, setAcknowledged] = useState("");
  const [isScanning, setIsScanning] = useState(false);
  const { warnings, error, isLoading, mutate } = useAiWarnings({ acknowledged });
  const { anomalies, mutate: mutateAnomalies } = useAiAnomalies();

  const handleAcknowledge = async (warning) => {
    try {
      await acknowledgeAiWarning(warning.id);
      await mutate();
    } catch (requestError) {
      toast.error(errorMessage(requestError, t("ai.common.error")));
    }
  };

  const handleScan = async () => {
    setIsScanning(true);
    try {
      const response = await scanAiAnomalies({ hours: 48 });
      toast.success(`${response.data.length}`);
      await mutateAnomalies();
    } catch (requestError) {
      toast.error(errorMessage(requestError, t("ai.common.error")));
    } finally {
      setIsScanning(false);
    }
  };

  return (
    <Page className="px-8 py-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-restro-text">{t("ai.warnings.title")}</h3>
          <p className="mt-1 text-sm text-restro-gray">{t("ai.warnings.subtitle")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            className="select select-bordered select-sm bg-transparent"
            value={acknowledged}
            onChange={(event) => setAcknowledged(event.target.value)}
          >
            <option value="">{t("ai.common.all")}</option>
            <option value="0">{t("ai.warnings.message")}</option>
            <option value="1">{t("ai.warnings.acknowledged")}</option>
          </select>
          <button
            type="button"
            onClick={() => mutate()}
            className="flex items-center gap-2 rounded-lg border border-restro-border-green bg-restro-bg-gray px-3 py-2 text-sm font-semibold text-restro-text"
          >
            <IconRefresh size={16} stroke={iconStroke} />
            {t("ai.common.refresh")}
          </button>
          <button
            type="button"
            disabled={isScanning}
            onClick={handleScan}
            className="flex items-center gap-2 rounded-lg bg-restro-green px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            <IconScan size={16} stroke={iconStroke} />
            {t("ai.warnings.scan")}
          </button>
        </div>
      </div>

      {isLoading ? (
        <LoadingState label={t("ai.common.loading")} />
      ) : error ? (
        <ErrorState message={t("ai.warnings.error")} onRetry={mutate} />
      ) : (
        <div className="mt-6 space-y-6">
          <Card title={t("ai.warnings.title")}>
            {!warnings.length ? (
              <EmptyState message={t("ai.warnings.empty")} />
            ) : (
              <SimpleTable
                columns={[
                  { key: "rule_code", label: t("ai.warnings.rule") },
                  { key: "message", label: t("ai.warnings.message") },
                  {
                    key: "severity",
                    label: t("ai.warnings.severity"),
                    render: (row) => <StatusBadge value={row.severity} />,
                  },
                  { key: "entity_type", label: t("ai.warnings.entity") },
                  { key: "created_at", label: t("ai.warnings.createdAt") },
                  {
                    key: "actions",
                    label: t("ai.common.actions"),
                    render: (row) =>
                      row.is_acknowledged ? (
                        <span className="inline-flex items-center gap-1 text-xs text-restro-green">
                          <IconCheck size={14} stroke={iconStroke} />
                          {t("ai.warnings.acknowledged")}
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleAcknowledge(row)}
                          className="rounded-md border border-restro-border-green px-2 py-1 text-xs text-restro-text"
                        >
                          {t("ai.warnings.acknowledge")}
                        </button>
                      ),
                  },
                ]}
                rows={warnings}
                emptyMessage={t("ai.warnings.empty")}
              />
            )}
          </Card>

          <Card title={t("ai.warnings.anomalies")}>
            {!anomalies.length ? (
              <EmptyState message={t("ai.warnings.noAnomalies")} />
            ) : (
              <SimpleTable
                columns={[
                  { key: "anomaly_type", label: t("ai.warnings.anomalyType") },
                  { key: "summary", label: t("ai.warnings.anomalySummary") },
                  {
                    key: "severity",
                    label: t("ai.warnings.severity"),
                    render: (row) => <StatusBadge value={row.severity} />,
                  },
                  { key: "score", label: t("ai.warnings.score") },
                  { key: "detected_at", label: t("ai.warnings.createdAt") },
                ]}
                rows={anomalies}
                emptyMessage={t("ai.warnings.noAnomalies")}
              />
            )}
          </Card>
        </div>
      )}

      <p className="mt-6 flex items-center gap-2 text-xs text-restro-gray">
        <IconAlertTriangle size={14} stroke={iconStroke} />
        {t("ai.warnings.subtitle")}
      </p>
    </Page>
  );
}
