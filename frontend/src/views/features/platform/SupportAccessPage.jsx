import React, { useState } from "react";
import Page from "../../../components/Page";
import { IconKey } from "@tabler/icons-react";
import toast from "react-hot-toast";
import { usePlatformTranslation } from "../../../i18n/features/platform";
import { createSupportGrant, revokeSupportGrant, useSupportGrants } from "./api";
import { EmptyState, ErrorState, LoadingState } from "./StateBlocks";

/**
 * The support access grants.
 *
 * A tenant owner can give a NAMED support user a temporary administrator
 * access. Every action taken under the grant is written to the audit trail
 * with the grant id.
 */
export default function SupportAccessPage() {
  const { t } = usePlatformTranslation();
  const { data: grants, error, isLoading, mutate } = useSupportGrants();
  const [form, setForm] = useState({ supportUsername: "", hours: 24, reason: "" });
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!form.supportUsername.trim()) {
      toast.error(t("support.supportUser"));
      return;
    }
    setBusy(true);
    try {
      await createSupportGrant({
        supportUsername: form.supportUsername.trim(),
        hours: Number(form.hours) || 24,
        reason: form.reason || null,
        scope: "admin",
      });
      toast.success(t("common.save"));
      setForm({ supportUsername: "", hours: 24, reason: "" });
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("common.somethingWentWrong"));
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (id) => {
    setBusy(true);
    try {
      await revokeSupportGrant(id);
      toast.success(t("common.save"));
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
      <h3 className="text-3xl font-light text-restro-text">{t("support.grantAccess")}</h3>
      <p className="mt-1 text-sm text-restro-gray">{t("support.grantAccessHint")}</p>

      <div className="mt-6 rounded-2xl border border-restro-border-green p-6">
        <div className="grid gap-3 md:grid-cols-3">
          <label className="block">
            <span className="text-xs text-restro-gray">{t("support.supportUser")}</span>
            <input
              type="text"
              value={form.supportUsername}
              onChange={(event) =>
                setForm((current) => ({ ...current, supportUsername: event.target.value }))
              }
              className="mt-1 w-full rounded-lg border border-restro-border-green bg-transparent px-3 py-2 text-sm text-restro-text"
            />
          </label>
          <label className="block">
            <span className="text-xs text-restro-gray">{t("support.hours")}</span>
            <input
              type="number"
              min={1}
              max={720}
              value={form.hours}
              onChange={(event) => setForm((current) => ({ ...current, hours: event.target.value }))}
              className="mt-1 w-full rounded-lg border border-restro-border-green bg-transparent px-3 py-2 text-sm text-restro-text"
            />
          </label>
          <label className="block">
            <span className="text-xs text-restro-gray">{t("support.reason")}</span>
            <input
              type="text"
              value={form.reason}
              onChange={(event) => setForm((current) => ({ ...current, reason: event.target.value }))}
              className="mt-1 w-full rounded-lg border border-restro-border-green bg-transparent px-3 py-2 text-sm text-restro-text"
            />
          </label>
        </div>

        <button
          type="button"
          onClick={submit}
          disabled={busy}
          className="mt-4 rounded-lg bg-restro-green px-4 py-2 text-sm font-medium text-white transition hover:bg-restro-green-button-hover disabled:opacity-60"
        >
          {t("support.grantAccess")}
        </button>
      </div>

      <h4 className="mt-8 text-lg font-medium text-restro-text">{t("support.grants")}</h4>

      {!grants.length ? (
        <EmptyState message={t("support.noGrants")} icon={IconKey} />
      ) : (
        <div className="mt-4 overflow-x-auto rounded-2xl border border-restro-border-green">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-restro-border-green text-restro-gray">
              <tr>
                <th className="px-4 py-3 font-medium">{t("support.supportUser")}</th>
                <th className="px-4 py-3 font-medium">{t("support.grantedBy")}</th>
                <th className="px-4 py-3 font-medium">{t("support.expiresAt")}</th>
                <th className="px-4 py-3 font-medium">{t("common.reset")}</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {grants.map((grant) => (
                <tr key={grant.id} className="border-b border-restro-border-green/40">
                  <td className="px-4 py-2 text-restro-text">{grant.support_username}</td>
                  <td className="px-4 py-2 text-restro-gray">{grant.granted_by}</td>
                  <td className="px-4 py-2 text-restro-gray">
                    {grant.expires_at ? new Date(grant.expires_at).toLocaleString() : "-"}
                  </td>
                  <td className="px-4 py-2 text-restro-gray">
                    {grant.status === "active" ? t("support.grantActive") : grant.status}
                  </td>
                  <td className="px-4 py-2 text-right">
                    {grant.status === "active" ? (
                      <button
                        type="button"
                        onClick={() => revoke(grant.id)}
                        disabled={busy}
                        className="rounded-lg border border-restro-border-green px-3 py-1 text-xs text-restro-red transition hover:bg-restro-bg-red"
                      >
                        {t("support.revoke")}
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
