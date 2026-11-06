import React, { useMemo, useState } from "react";
import Page from "../../../components/Page";
import { IconFlag, IconHistory, IconRefresh } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import toast from "react-hot-toast";
import { useCoreTranslation } from "../../../i18n/features/core";
import { setFeatureFlag, useFeatureFlagAudit, useFeatureFlags } from "./api";

export default function FeatureFlagsPage() {
  const { t } = useCoreTranslation();
  const { data: flags, error, isLoading, mutate } = useFeatureFlags();
  const { data: auditRows } = useFeatureFlagAudit();
  const [busy, setBusy] = useState(null);

  const grouped = useMemo(() => {
    const map = {};
    for (const flag of flags) {
      const module = flag.module || "other";
      if (!map[module]) map[module] = [];
      map[module].push(flag);
    }
    return map;
  }, [flags]);

  const handleToggle = async (flag, enabled) => {
    setBusy(flag.code);
    try {
      toast.loading(t("core.common.pleaseWait"));
      await setFeatureFlag(flag.code, enabled);
      toast.dismiss();
      toast.success(t("core.flags.toggled"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.dismiss();
      toast.error(err?.response?.data?.message || t("core.common.somethingWentWrong"));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Page className="px-8 py-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-restro-text">{t("core.flags.title")}</h3>
          <p className="text-sm text-restro-gray mt-1">{t("core.flags.subtitle")}</p>
        </div>
        <button
          onClick={() => mutate()}
          className="text-sm rounded-lg border transition active:scale-95 hover:shadow-lg px-3 py-2 flex items-center gap-1 text-restro-text bg-restro-gray border-restro-border-green hover:bg-restro-button-hover"
        >
          <IconRefresh stroke={iconStroke} /> {t("core.common.reset")}
        </button>
      </div>

      {isLoading ? (
        <div className="mt-10 flex items-center justify-center gap-3 text-restro-text">
          <span className="loading loading-spinner loading-md" />
          <span>{t("core.common.loading")}</span>
        </div>
      ) : error ? (
        <div className="mt-10 rounded-2xl border border-restro-border-green p-8 text-center">
          <p className="text-restro-text">{t("core.flags.error")}</p>
          <button
            onClick={() => mutate()}
            className="mt-4 text-sm rounded-lg border px-3 py-2 text-restro-text bg-restro-gray border-restro-border-green hover:bg-restro-button-hover"
          >
            {t("core.common.reset")}
          </button>
        </div>
      ) : !flags.length ? (
        <div className="mt-10 rounded-2xl border border-dashed border-restro-border-green p-12 text-center">
          <IconFlag size={42} stroke={iconStroke} className="mx-auto text-restro-gray" />
          <p className="mt-4 text-restro-text">{t("core.flags.empty")}</p>
        </div>
      ) : (
        <div className="mt-8 flex flex-col gap-8">
          {Object.entries(grouped).map(([module, moduleFlags]) => (
            <div key={module}>
              <p className="text-xs uppercase tracking-wide text-restro-gray mb-3">{module}</p>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {moduleFlags.map((flag) => (
                  <div
                    key={flag.code}
                    className="px-4 py-3 border rounded-2xl text-restro-text border-restro-border-green bg-restro-card-bg flex items-start justify-between gap-3"
                  >
                    <div>
                      <p className="font-medium">{flag.name}</p>
                      <p className="text-xs text-restro-gray mt-1">{flag.description}</p>
                      <div className="flex flex-wrap items-center gap-2 mt-2">
                        <span className="badge badge-sm badge-outline">{flag.code}</span>
                        {flag.overridden ? (
                          <span className="badge badge-sm badge-warning">
                            {t("core.flags.overridden")}
                          </span>
                        ) : (
                          <span className="badge badge-sm badge-ghost">
                            {t("core.flags.defaultValue")}:{" "}
                            {flag.default_enabled ? t("core.common.yes") : t("core.common.no")}
                          </span>
                        )}
                      </div>
                    </div>

                    <label className="relative flex cursor-pointer no-drag items-center">
                      <input
                        type="checkbox"
                        className="sr-only peer"
                        checked={!!flag.effective_enabled}
                        disabled={busy === flag.code}
                        onChange={(e) => handleToggle(flag, e.target.checked)}
                      />
                      <div className="w-11 h-6 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-restro-bg-gray after:border after:rounded-full after:h-5 after:w-5 after:transition-all bg-restro-checkbox peer-checked:bg-restro-green" />
                    </label>
                  </div>
                ))}
              </div>
            </div>
          ))}

          <div>
            <div className="flex items-center gap-2 mb-3">
              <IconHistory size={18} stroke={iconStroke} />
              <p className="text-xs uppercase tracking-wide text-restro-gray">
                {t("core.flags.audit")}
              </p>
            </div>

            {!auditRows?.length ? (
              <p className="text-sm text-restro-gray">{t("core.flags.auditEmpty")}</p>
            ) : (
              <div className="overflow-x-auto w-full">
                <table className="table table-sm table-zebra border w-full border-restro-border-green">
                  <thead>
                    <tr>
                      <th>{t("core.flags.module")}</th>
                      <th>{t("core.common.status")}</th>
                      <th>{t("core.flags.changedBy")}</th>
                      <th>{t("core.flags.changedAt")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {auditRows.map((row) => (
                      <tr key={row.id}>
                        <td>{row.feature_code}</td>
                        <td>{row.enabled ? t("core.common.yes") : t("core.common.no")}</td>
                        <td>{row.changed_by || "—"}</td>
                        <td>{row.created_at}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </Page>
  );
}
