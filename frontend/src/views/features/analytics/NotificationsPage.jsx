import React, { useMemo, useState } from "react";
import Page from "../../../components/Page";
import toast from "react-hot-toast";
import {
  IconBell,
  IconCheck,
  IconRefresh,
  IconSend,
  IconTrash,
} from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useAnalyticsTranslation } from "../../../i18n/features/analytics";
import {
  createNotification,
  deleteNotification,
  deleteNotificationPreference,
  markAllNotificationsRead,
  markNotificationRead,
  setNotificationPreference,
  useNotificationChannels,
  useNotificationLogs,
  useNotificationPreferences,
  useNotifications,
  useNotificationUsage,
  useUnreadCount,
} from "./api";
import {
  Card,
  EmptyState,
  ErrorState,
  Field,
  LoadingState,
  SimpleTable,
  StatusBadge,
} from "./ui";

const SEVERITIES = ["info", "success", "warning", "error"];
const CHANNELS = ["in_app", "email", "sms", "whatsapp", "push"];

export default function NotificationsPage() {
  const { t } = useAnalyticsTranslation();
  const [page, setPage] = useState(1);
  const [isRead, setIsRead] = useState("");
  const [showCompose, setShowCompose] = useState(false);

  const perPage = 20;
  const { data: notifications, pagination, error, isLoading, mutate } = useNotifications({
    page,
    perPage,
    isRead,
  });
  const { unread, mutate: mutateUnread } = useUnreadCount();
  const { data: channels } = useNotificationChannels();
  const { data: usage } = useNotificationUsage();
  const { data: preferences, mutate: mutatePreferences } = useNotificationPreferences();
  const { data: logs, mutate: mutateLogs } = useNotificationLogs({ perPage: 15 });

  const [compose, setCompose] = useState({
    type: "general",
    title: "",
    body: "",
    severity: "info",
    recipients: "",
    channels: ["in_app"],
  });

  const sandboxProviders = useMemo(
    () => (channels || []).filter((channel) => channel.isSandbox),
    [channels]
  );

  const handleRead = async (id) => {
    try {
      await markNotificationRead(id);
      await Promise.all([mutate(), mutateUnread()]);
    } catch (requestError) {
      console.error(requestError);
      toast.error(t("analytics.common.error"));
    }
  };

  const handleReadAll = async () => {
    try {
      await markAllNotificationsRead();
      await Promise.all([mutate(), mutateUnread()]);
      toast.success(t("analytics.notifications.markAllRead"));
    } catch (requestError) {
      console.error(requestError);
      toast.error(t("analytics.common.error"));
    }
  };

  const handleDelete = async (id) => {
    try {
      await deleteNotification(id);
      await Promise.all([mutate(), mutateUnread()]);
      toast.success(t("analytics.notifications.deleted"));
    } catch (requestError) {
      console.error(requestError);
      toast.error(t("analytics.common.error"));
    }
  };

  const handleCompose = async (event) => {
    event.preventDefault();
    try {
      await createNotification({
        type: compose.type,
        title: compose.title || undefined,
        body: compose.body || undefined,
        severity: compose.severity,
        recipients: compose.recipients
          .split(",")
          .map((value) => value.trim())
          .filter(Boolean),
        channels: compose.channels,
      });
      toast.success(t("analytics.notifications.composeSent"));
      setShowCompose(false);
      setCompose({ ...compose, title: "", body: "", recipients: "" });
      await Promise.all([mutate(), mutateUnread(), mutateLogs()]);
    } catch (requestError) {
      console.error(requestError);
      toast.error(requestError?.response?.data?.message || t("analytics.common.error"));
    }
  };

  const togglePreference = async (preference) => {
    try {
      await setNotificationPreference({
        channel: preference.channel,
        eventKey: preference.event_key,
        enabled: !preference.enabled,
      });
      await mutatePreferences();
      toast.success(t("analytics.notifications.preferenceSaved"));
    } catch (requestError) {
      console.error(requestError);
      toast.error(t("analytics.common.error"));
    }
  };

  const removePreference = async (preference) => {
    try {
      await deleteNotificationPreference(preference.channel, preference.event_key);
      await mutatePreferences();
      toast.success(t("analytics.notifications.preferenceSaved"));
    } catch (requestError) {
      console.error(requestError);
      toast.error(t("analytics.common.error"));
    }
  };

  const totalPages = pagination?.total ? Math.ceil(pagination.total / perPage) : 1;

  return (
    <Page className="px-8 py-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-restro-text">{t("analytics.notifications.title")}</h3>
          <p className="mt-1 text-sm text-restro-gray">{t("analytics.notifications.subtitle")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-restro-bg-gray px-3 py-1 text-xs font-semibold text-restro-text">
            {t("analytics.notifications.unread")}: {unread}
          </span>
          <button
            type="button"
            onClick={() => setShowCompose((current) => !current)}
            className="flex items-center gap-2 rounded-lg border border-restro-border-green bg-restro-green px-3 py-2 text-sm font-semibold text-white"
          >
            <IconSend size={16} stroke={iconStroke} /> {t("analytics.notifications.compose")}
          </button>
          <button
            type="button"
            onClick={handleReadAll}
            className="flex items-center gap-2 rounded-lg border border-restro-border-green bg-restro-bg-gray px-3 py-2 text-sm font-semibold text-restro-text"
          >
            <IconCheck size={16} stroke={iconStroke} /> {t("analytics.notifications.markAllRead")}
          </button>
          <button
            type="button"
            onClick={() => {
              mutate();
              mutateUnread();
              mutateLogs();
            }}
            className="flex items-center gap-2 rounded-lg border border-restro-border-green bg-restro-bg-gray px-3 py-2 text-sm font-semibold text-restro-text"
          >
            <IconRefresh size={16} stroke={iconStroke} /> {t("analytics.common.refresh")}
          </button>
        </div>
      </div>

      {sandboxProviders.length > 0 && (
        <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
          {t("analytics.notifications.sandboxNotice")}
        </p>
      )}

      {showCompose && (
        <Card title={t("analytics.notifications.compose")} className="mt-6">
          <form onSubmit={handleCompose} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={t("analytics.notifications.type")}>
              <input
                className="input input-bordered input-sm w-full bg-transparent"
                value={compose.type}
                onChange={(event) => setCompose({ ...compose, type: event.target.value })}
              />
            </Field>
            <Field label={t("analytics.notifications.severity")}>
              <select
                className="select select-bordered select-sm w-full bg-transparent"
                value={compose.severity}
                onChange={(event) => setCompose({ ...compose, severity: event.target.value })}
              >
                {SEVERITIES.map((severity) => (
                  <option key={severity} value={severity}>
                    {t(`analytics.notifications.severity${severity.charAt(0).toUpperCase()}${severity.slice(1)}`)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("analytics.notifications.composeTitle")}>
              <input
                className="input input-bordered input-sm w-full bg-transparent"
                value={compose.title}
                onChange={(event) => setCompose({ ...compose, title: event.target.value })}
              />
            </Field>
            <Field label={t("analytics.notifications.composeRecipients")}>
              <input
                className="input input-bordered input-sm w-full bg-transparent"
                value={compose.recipients}
                onChange={(event) => setCompose({ ...compose, recipients: event.target.value })}
              />
            </Field>
            <div className="sm:col-span-2">
              <Field label={t("analytics.notifications.composeBody")}>
                <textarea
                  rows={3}
                  className="textarea textarea-bordered w-full bg-transparent"
                  value={compose.body}
                  onChange={(event) => setCompose({ ...compose, body: event.target.value })}
                />
              </Field>
            </div>
            <div className="sm:col-span-2">
              <span className="mb-1 block text-xs font-semibold text-restro-text">
                {t("analytics.notifications.channel")}
              </span>
              <div className="flex flex-wrap gap-3">
                {CHANNELS.map((channel) => (
                  <label key={channel} className="flex items-center gap-2 text-sm text-restro-text">
                    <input
                      type="checkbox"
                      className="checkbox checkbox-sm"
                      checked={compose.channels.includes(channel)}
                      onChange={(event) =>
                        setCompose({
                          ...compose,
                          channels: event.target.checked
                            ? [...compose.channels, channel]
                            : compose.channels.filter((entry) => entry !== channel),
                        })
                      }
                    />
                    {channel}
                  </label>
                ))}
              </div>
            </div>
            <div className="sm:col-span-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCompose(false)}
                className="rounded-lg border border-restro-border-green bg-restro-bg-gray px-4 py-2 text-sm font-semibold text-restro-text"
              >
                {t("analytics.common.cancel")}
              </button>
              <button
                type="submit"
                className="rounded-lg border border-restro-border-green bg-restro-green px-4 py-2 text-sm font-semibold text-white"
              >
                {t("analytics.notifications.composeSend")}
              </button>
            </div>
          </form>
        </Card>
      )}

      {isLoading ? (
        <LoadingState label={t("analytics.common.loading")} />
      ) : error ? (
        <ErrorState message={t("analytics.notifications.error")} onRetry={mutate} />
      ) : !notifications.length ? (
        <EmptyState message={t("analytics.notifications.empty")} />
      ) : (
        <Card
          className="mt-6"
          title={t("analytics.notifications.title")}
          actions={
            <select
              className="select select-bordered select-sm bg-transparent"
              value={isRead}
              onChange={(event) => {
                setIsRead(event.target.value);
                setPage(1);
              }}
            >
              <option value="">{t("analytics.common.all")}</option>
              <option value="0">{t("analytics.notifications.unread")}</option>
              <option value="1">{t("analytics.common.yes")}</option>
            </select>
          }
        >
          <SimpleTable
            emptyMessage={t("analytics.notifications.empty")}
            columns={[
              { key: "created_at", label: t("analytics.notifications.createdAt") },
              { key: "title", label: t("analytics.notifications.composeTitle") },
              {
                key: "severity",
                label: t("analytics.common.status"),
                render: (row) => <StatusBadge value={row.severity} />,
              },
              { key: "recipient_username", label: t("analytics.notifications.composeRecipients") },
              {
                key: "actions",
                label: t("analytics.common.actions"),
                render: (row) => (
                  <div className="flex gap-2">
                    {!row.is_read && (
                      <button
                        type="button"
                        title={t("analytics.notifications.markRead")}
                        onClick={() => handleRead(row.id)}
                        className="rounded-md border border-restro-border-green p-1 text-restro-text"
                      >
                        <IconCheck size={14} stroke={iconStroke} />
                      </button>
                    )}
                    <button
                      type="button"
                      title={t("analytics.notifications.delete")}
                      onClick={() => handleDelete(row.id)}
                      className="rounded-md border border-red-200 p-1 text-red-600"
                    >
                      <IconTrash size={14} stroke={iconStroke} />
                    </button>
                  </div>
                ),
              },
            ]}
            rows={notifications}
          />

          <div className="mt-4 flex items-center justify-end gap-3">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
              className="rounded-lg border border-restro-border-green bg-restro-bg-gray px-3 py-1.5 text-sm text-restro-text disabled:opacity-40"
            >
              {t("analytics.common.previous")}
            </button>
            <span className="text-xs text-restro-gray">
              {t("analytics.common.page")} {page} {t("analytics.common.of")} {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
              className="rounded-lg border border-restro-border-green bg-restro-bg-gray px-3 py-1.5 text-sm text-restro-text disabled:opacity-40"
            >
              {t("analytics.common.next")}
            </button>
          </div>
        </Card>
      )}

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card title={t("analytics.notifications.preferences")} subtitle={t("analytics.notifications.preferencesHint")}>
          {!preferences.length ? (
            <p className="py-6 text-center text-sm text-restro-text">{t("analytics.common.empty")}</p>
          ) : (
            <SimpleTable
              columns={[
                { key: "channel", label: t("analytics.notifications.channel") },
                { key: "event_key", label: t("analytics.notifications.event") },
                {
                  key: "enabled",
                  label: t("analytics.common.status"),
                  render: (row) => (
                    <StatusBadge
                      value={row.enabled ? t("analytics.notifications.enabled") : t("analytics.notifications.muted")}
                      tone={row.enabled ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}
                    />
                  ),
                },
                {
                  key: "actions",
                  label: t("analytics.common.actions"),
                  render: (row) => (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => togglePreference(row)}
                        className="rounded-md border border-restro-border-green px-2 py-1 text-xs text-restro-text"
                      >
                        {row.enabled ? t("analytics.notifications.muted") : t("analytics.notifications.enabled")}
                      </button>
                      <button
                        type="button"
                        onClick={() => removePreference(row)}
                        className="rounded-md border border-red-200 px-2 py-1 text-xs text-red-600"
                      >
                        {t("analytics.common.delete")}
                      </button>
                    </div>
                  ),
                },
              ]}
              rows={preferences}
            />
          )}
        </Card>

        <Card title={t("analytics.notifications.usage")}>
          <p className="text-sm text-restro-text">
            {t("analytics.notifications.quota")}: {usage?.used ?? 0} / {usage?.limit ?? 0}
          </p>
          <p className="mt-1 text-xs text-restro-gray">
            {usage?.period} — {t("analytics.notifications.channels")}
          </p>
          {channels?.length ? (
            <ul className="mt-4 space-y-2">
              {channels.map((channel) => (
                <li key={channel.channel} className="flex items-start justify-between gap-3 text-sm">
                  <span className="text-restro-text">
                    {channel.label}
                    {channel.note ? (
                      <span className="block text-[11px] text-restro-gray">{channel.note}</span>
                    ) : null}
                  </span>
                  <StatusBadge
                    value={channel.available ? t("analytics.common.yes") : t("analytics.common.no")}
                    tone={channel.available ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}
                  />
                </li>
              ))}
            </ul>
          ) : null}
        </Card>
      </div>

      <Card className="mt-6" title={t("analytics.notifications.logs")}>
        {!logs.length ? (
          <p className="py-6 text-center text-sm text-restro-text">{t("analytics.notifications.logsEmpty")}</p>
        ) : (
          <SimpleTable
            columns={[
              { key: "created_at", label: t("analytics.notifications.createdAt") },
              { key: "channel", label: t("analytics.notifications.channel") },
              {
                key: "status",
                label: t("analytics.common.status"),
                render: (row) => <StatusBadge value={row.status} />,
              },
              { key: "provider", label: t("analytics.notifications.provider") },
              { key: "destination", label: t("analytics.notifications.destination") },
              { key: "error_message", label: t("analytics.notifications.errorMessage") },
            ]}
            rows={logs}
          />
        )}
      </Card>

      <p className="mt-6 flex items-center gap-2 text-xs text-restro-gray">
        <IconBell size={14} stroke={iconStroke} />
        {t("analytics.notifications.sandboxNotice")}
      </p>
    </Page>
  );
}
