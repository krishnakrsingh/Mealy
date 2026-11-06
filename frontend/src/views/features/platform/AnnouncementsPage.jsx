import React, { useState } from "react";
import Page from "../../../components/Page";
import { IconBell, IconX } from "@tabler/icons-react";
import toast from "react-hot-toast";
import { usePlatformTranslation } from "../../../i18n/features/platform";
import { dismissAnnouncement, useAnnouncements } from "./api";
import { EmptyState, ErrorState, LoadingState } from "./StateBlocks";

/**
 * The announcements of the platform.
 *
 * A tenant sees the announcements that target it and can dismiss them; the
 * dismissal is recorded per tenant.
 */
export default function AnnouncementsPage() {
  const { t } = usePlatformTranslation();
  const { data: announcements, error, isLoading, mutate } = useAnnouncements();
  const [busy, setBusy] = useState(false);

  const dismiss = async (id) => {
    setBusy(true);
    try {
      await dismissAnnouncement(id);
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
      <h3 className="text-3xl font-light text-restro-text">{t("announcements.title")}</h3>
      <p className="mt-1 text-sm text-restro-gray">{t("announcements.subtitle")}</p>

      {!announcements.length ? (
        <EmptyState message={t("announcements.empty")} icon={IconBell} />
      ) : (
        <ul className="mt-6 space-y-3">
          {announcements.map((announcement) => (
            <li
              key={announcement.id}
              className="rounded-2xl border border-restro-border-green p-5"
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-xs uppercase tracking-wide text-restro-gray">
                    {announcement.displayType === "modal" ? t("announcements.modal") : t("announcements.banner")}
                  </p>
                  <h4 className="mt-1 text-lg font-medium text-restro-text">
                    {announcement.title}
                  </h4>
                  <p className="mt-2 whitespace-pre-line text-sm text-restro-gray">
                    {announcement.body}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => dismiss(announcement.id)}
                  disabled={busy}
                  title={t("announcements.dismiss")}
                  className="rounded-lg border border-restro-border-green p-2 text-restro-gray transition hover:bg-restro-button-hover"
                >
                  <IconX size={16} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}
