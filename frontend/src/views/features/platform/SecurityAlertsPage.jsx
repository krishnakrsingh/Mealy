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
          <h3 className="text-3xl font-light text-restro-text">{t("alerts.title")}</h3>
          <p className="mt-1 text-sm text-restro-gray">{t("alerts.subtitle")}</p>
        </div>
        <button
          type="button"
          onClick={scan}
          disabled={busy}
          className="rounded-lg border border-restro-border-green px-3 py-2 text-sm text-restro-text transition hover:bg-restro-button-hover disabled:opacity-60"
        >
          {t("alerts.scan")}
        </button>
      </div>

      {!alerts.length ? (
        <EmptyState message={t("alerts.empty")} icon={IconShieldExclamation} />
      ) : (
        <div className="mt-6 overflow-x-auto rounded-2xl border border-restro-border-green">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-restro-border-green text-restro-gray">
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
                <tr key={alert.id} className="border-b border-restro-border-green/40">
                  <td className="px-4 py-2 text-restro-text">
                    {t(`alerts.rules.${alert.rule_code}`)}
                  </td>
                  <td className="px-4 py-2 text-restro-gray">{alert.severity}</td>
                  <td className="px-4 py-2 text-restro-gray">{alert.username || "-"}</td>
                  <td className="px-4 py-2 text-restro-gray">{alert.summary}</td>
                  <td className="px-4 py-2 text-restro-gray">{alert.status}</td>
                  <td className="px-4 py-2 text-right">
                    {alert.status === "open" ? (
                      <button
                        type="button"
                        onClick={() => changeStatus(alert.id, "acknowledged")}
                        disabled={busy}
                        className="rounded-lg border border-restro-border-green px-3 py-1 text-xs text-restro-text transition hover:bg-restro-button-hover"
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
