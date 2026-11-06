import React, { useState } from "react";
import Page from "../../../components/Page";
import { IconBug } from "@tabler/icons-react";
import toast from "react-hot-toast";
import { usePlatformTranslation } from "../../../i18n/features/platform";
import { createBugReport, useBugReports, useClientErrorRoutes, useClientErrors } from "./api";
import { EmptyState, ErrorState, LoadingState } from "./StateBlocks";

/**
 * The client error telemetry and the bug report form.
 *
 * The bug report can optionally be rewritten by the AI provider (the raw text
 * is always kept).
 */
export default function ClientErrorsPage() {
  const { t } = usePlatformTranslation();
  const { data: errors, error, isLoading, mutate } = useClientErrors();
  const { data: routes } = useClientErrorRoutes();
  const { data: reports, mutate: mutateReports } = useBugReports();

  const [form, setForm] = useState({ title: "", description: "", useAI: false, screenshot: null });
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!form.title.trim() || !form.description.trim()) {
      toast.error(t("clientErrors.bugTitle"));
      return;
    }
    setBusy(true);
    try {
      await createBugReport({
        title: form.title.trim(),
        description: form.description.trim(),
        useAI: form.useAI,
        screenshotPath: form.screenshot ? form.screenshot.name : null,
      });
      toast.success(t("clientErrors.submitted"));
      setForm({ title: "", description: "", useAI: false, screenshot: null });
      await mutateReports();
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
      <h3 className="text-3xl font-light text-restro-text">{t("clientErrors.title")}</h3>
      <p className="mt-1 text-sm text-restro-gray">{t("clientErrors.subtitle")}</p>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_360px]">
        <div>
          {!errors.length ? (
            <EmptyState message={t("clientErrors.empty")} icon={IconBug} />
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-restro-border-green">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-restro-border-green text-restro-gray">
                  <tr>
                    <th className="px-4 py-3 font-medium">{t("clientErrors.message")}</th>
                    <th className="px-4 py-3 font-medium">{t("clientErrors.route")}</th>
                    <th className="px-4 py-3 font-medium">{t("clientErrors.user")}</th>
                    <th className="px-4 py-3 font-medium">{t("clientErrors.occurrences")}</th>
                  </tr>
                </thead>
                <tbody>
                  {errors.map((row) => (
                    <tr key={row.id} className="border-b border-restro-border-green/40">
                      <td className="px-4 py-2 text-restro-text">{row.message}</td>
                      <td className="px-4 py-2 text-restro-gray">{row.route || "-"}</td>
                      <td className="px-4 py-2 text-restro-gray">{row.username || "-"}</td>
                      <td className="px-4 py-2 text-restro-gray">{row.occurrence_count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {routes.length ? (
            <div className="mt-6">
              <h4 className="text-lg font-medium text-restro-text">
                {t("clientErrors.byRoute")}
              </h4>
              <ul className="mt-3 space-y-1 text-sm text-restro-gray">
                {routes.map((row) => (
                  <li key={row.route}>
                    {row.route} — {row.occurrences} ({row.errors})
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>

        <div className="rounded-2xl border border-restro-border-green p-5">
          <h4 className="text-lg font-medium text-restro-text">{t("clientErrors.reportBug")}</h4>

          <input
            type="text"
            value={form.title}
            onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))}
            placeholder={t("clientErrors.bugTitle")}
            className="mt-3 w-full rounded-lg border border-restro-border-green bg-transparent px-3 py-2 text-sm text-restro-text"
          />

          <textarea
            rows={6}
            value={form.description}
            onChange={(event) =>
              setForm((current) => ({ ...current, description: event.target.value }))
            }
            placeholder={t("clientErrors.bugDescription")}
            className="mt-2 w-full rounded-lg border border-restro-border-green bg-transparent px-3 py-2 text-sm text-restro-text"
          />

          <label className="mt-2 flex items-center gap-2 text-sm text-restro-text">
            <input
              type="checkbox"
              className="checkbox"
              checked={form.useAI}
              onChange={(event) =>
                setForm((current) => ({ ...current, useAI: event.target.checked }))
              }
            />
            {t("clientErrors.useAI")}
          </label>

          <label className="mt-2 block text-sm text-restro-gray">
            {t("clientErrors.screenshot")}
            <input
              type="file"
              accept="image/*"
              onChange={(event) =>
                setForm((current) => ({ ...current, screenshot: event.target.files?.[0] || null }))
              }
              className="mt-1 block w-full text-xs"
            />
          </label>

          <button
            type="button"
            onClick={submit}
            disabled={busy}
            className="mt-4 w-full rounded-lg bg-restro-green px-4 py-2 text-sm font-medium text-white transition hover:bg-restro-green-button-hover disabled:opacity-60"
          >
            {t("clientErrors.submit")}
          </button>

          {reports.length ? (
            <ul className="mt-6 space-y-2">
              {reports.map((report) => (
                <li
                  key={report.id}
                  className="rounded-xl border border-restro-border-green p-3 text-xs text-restro-gray"
                >
                  <p className="text-restro-text">{report.title}</p>
                  <p className="mt-1">{report.status}</p>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
    </Page>
  );
}
