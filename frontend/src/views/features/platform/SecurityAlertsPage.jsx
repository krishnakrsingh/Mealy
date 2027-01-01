import React, { useState } from "react";
import Page from "../../../components/Page";
import { IconShieldExclamation } from "@tabler/icons-react";
import toast from "react-hot-toast";
import { usePlatformTranslation } from "../../../i18n/features/platform";
import { scanSecurityAlerts, setAlertStatus, useSecurityAlerts } from "./api";
import { EmptyState, ErrorState, LoadingState } from "./StateBlocks";

/**
 * The security alerts of the anomaly rules engine.
 */
export default function SecurityAlertsPage() {
  const { t } = usePlatformTranslation();
  const { data: alerts, error, isLoading, mutate } = useSecurityAlerts();
  const [busy, setBusy] = useState(false);

  const scan = async () => {
    setBusy(true);
    try {
      const result = await scanSecurityAlerts(1);
      toast.success(`${result?.data?.detected ?? 0}`);
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("common.somethingWentWrong"));
    } finally {
      setBusy(false);
    }
  };

  const changeStatus = async (id, status) => {
    setBusy(true);
    try {
      await setAlertStatus(id, status);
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

  return (
    <Page className="px-8 py-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-mealy-text">{t("alerts.title")}</h3>
          <p className="mt-1 text-sm text-mealy-gray">{t("alerts.subtitle")}</p>
        </div>
        <button
          type="button"
          onClick={scan}
          disabled={busy}
          className="rounded-lg border border-mealy-border-green px-3 py-2 text-sm text-mealy-text transition hover:bg-mealy-button-hover disabled:opacity-60"
        >
          {t("alerts.scan")}
        </button>
      </div>

      {!alerts.length ? (
        <EmptyState message={t("alerts.empty")} icon={IconShieldExclamation} />
      ) : (
        <div className="mt-6 overflow-x-auto rounded-2xl border border-mealy-border-green">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-mealy-border-green text-mealy-gray">
              <tr>
                <th className="px-4 py-3 font-medium">{t("alerts.rule")}</th>
                <th className="px-4 py-3 font-medium">{t("alerts.severity")}</th>
                <th className="px-4 py-3 font-medium">{t("alerts.user")}</th>
                <th className="px-4 py-3 font-medium">{t("alerts.summary")}</th>
                <th className="px-4 py-3 font-medium">{t("alerts.status")}</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {alerts.map((alert) => (
                <tr key={alert.id} className="border-b border-mealy-border-green/40">
                  <td className="px-4 py-2 text-mealy-text">
                    {t(`alerts.rules.${alert.rule_code}`)}
                  </td>
                  <td className="px-4 py-2 text-mealy-gray">{alert.severity}</td>
                  <td className="px-4 py-2 text-mealy-gray">{alert.username || "-"}</td>
                  <td className="px-4 py-2 text-mealy-gray">{alert.summary}</td>
                  <td className="px-4 py-2 text-mealy-gray">{alert.status}</td>
                  <td className="px-4 py-2 text-right">
                    {alert.status === "open" ? (
                      <button
                        type="button"
                        onClick={() => changeStatus(alert.id, "acknowledged")}
                        disabled={busy}
                        className="rounded-lg border border-mealy-border-green px-3 py-1 text-xs text-mealy-text transition hover:bg-mealy-button-hover"
                      >
                        {t("alerts.acknowledged")}
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Page>
  );
}
