/**
 * Kitchen messages — the kitchen tells a waiter (or the whole floor) that an
 * order is delayed or out of stock, and the waiter resolves the message.
 */

import React, { useState } from "react";
import {
  IconBroadcast,
  IconCheck,
  IconMessageCircle,
  IconPlus,
  IconRefresh,
  IconSend,
} from "@tabler/icons-react";
import Page from "../../../components/Page";
import {
  DataTable,
  EmptyState,
  ErrorState,
  LoadingState,
  Modal,
  StatusBadge,
} from "../../../components/ui";
import { iconStroke } from "../../../config/config";
import toast from "react-hot-toast";
import {
  resolveKitchenMessage,
  sendKitchenMessage,
  useKitchenMessageBadge,
  useKitchenMessages,
} from "./api";

const FILTERS = [
  { value: "open", label: "Open" },
  { value: "resolved", label: "Resolved" },
  { value: "", label: "All" },
];

const QUICK_REASONS = [
  { label: "Delayed 15 min", text: "Delayed 15 min", severity: "warning" },
  { label: "Out of stock — substitute", text: "Out of stock — need a substitute", severity: "critical" },
  { label: "Ready for pickup", text: "Ready for pickup", severity: "info" },
];

const SEVERITY_CLASSES = {
  info: "bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300",
  warning: "bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300",
  critical: "bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300",
};

const EMPTY_FORM = {
  order_id: "",
  to_username: "",
  broadcast: true,
  severity: "info",
  message: "",
};

const apiError = (error, fallback) =>
  error?.response?.data?.message || error?.message || fallback;

function ageLabel(value) {
  if (!value) return "—";
  const created = new Date(value).getTime();
  if (!Number.isFinite(created)) return "—";
  const seconds = Math.max(0, Math.floor((Date.now() - created) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} d ago`;
}

export default function KitchenMessagesPage({ embedded = false }) {
  const [filter, setFilter] = useState("open");
  const {
    data: messages,
    error,
    isLoading,
    mutate,
  } = useKitchenMessages({ status: filter });
  const { data: badge, mutate: mutateBadge } = useKitchenMessageBadge();

  const [composeOpen, setComposeOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [resolving, setResolving] = useState(null);

  const openCompose = () => {
    setForm(EMPTY_FORM);
    setComposeOpen(true);
  };

  const send = async () => {
    if (!form.message.trim()) {
      toast.error("Write a message first");
      return;
    }
    setBusy(true);
    try {
      await sendKitchenMessage({
        order_id: form.order_id ? Number(form.order_id) : undefined,
        message: form.message.trim(),
        severity: form.severity,
        to_username: form.broadcast ? undefined : form.to_username.trim() || undefined,
        broadcast: Boolean(form.broadcast),
      });
      toast.success("Message sent");
      setComposeOpen(false);
      setForm(EMPTY_FORM);
      await Promise.all([mutate(), mutateBadge()]);
    } catch (error) {
      toast.error(apiError(error, "Could not send the message"));
    } finally {
      setBusy(false);
    }
  };

  const resolve = async (message) => {
    setResolving(message.id);
    try {
      await resolveKitchenMessage(message.id);
      toast.success("Message resolved");
      await Promise.all([mutate(), mutateBadge()]);
    } catch (error) {
      toast.error(apiError(error, "Could not resolve the message"));
    } finally {
      setResolving(null);
    }
  };

  const columns = [
    {
      key: "message",
      header: "Message",
      sortable: false,
      render: (message) => (
        <div className="max-w-md">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                SEVERITY_CLASSES[message.severity] || SEVERITY_CLASSES.info
              }`}
            >
              {message.severity || "info"}
            </span>
            {Number(message.is_broadcast) === 1 ? (
              <span className="inline-flex items-center gap-1 text-[11px] text-restro-text">
                <IconBroadcast size={12} stroke={iconStroke} aria-hidden="true" />
                Broadcast
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-sm font-semibold text-foreground">{message.message}</p>
        </div>
      ),
    },
    {
      key: "order",
      header: "Order",
      sortable: false,
      render: (message) => (
        <span className="text-sm text-restro-text">
          {message.token_no
            ? `#${message.token_no}`
            : message.order_id
              ? `#${message.order_id}`
              : "—"}
        </span>
      ),
    },
    {
      key: "from_username",
      header: "From",
      sortable: false,
      render: (message) => (
        <span className="text-sm text-foreground">{message.from_username || "Kitchen"}</span>
      ),
    },
    {
      key: "to_username",
      header: "To",
      sortable: false,
      render: (message) => (
        <span className="text-sm text-restro-text">
          {Number(message.is_broadcast) === 1
            ? "Whole floor"
            : message.to_username || "Waiter"}
        </span>
      ),
    },
    {
      key: "created_at",
      header: "Age",
      sortable: false,
      render: (message) => (
        <span className="text-sm text-restro-text" title={message.created_at || undefined}>
          {ageLabel(message.created_at)}
        </span>
      ),
    },
    {
      key: "status",
      header: "Status",
      sortable: false,
      render: (message) => (
        <StatusBadge
          domain="generic"
          status={message.status === "resolved" ? "closed" : "open"}
          label={message.status === "resolved" ? "Resolved" : "Open"}
        />
      ),
    },
    {
      key: "actions",
      header: "Actions",
      sortable: false,
      render: (message) =>
        message.status === "open" ? (
          <button
            type="button"
            onClick={() => resolve(message)}
            disabled={resolving === message.id}
            className="inline-flex items-center gap-1 rounded-lg border border-restro-border-green px-2 py-1 text-xs font-semibold text-restro-text transition hover:bg-restro-button-hover disabled:opacity-40"
          >
            <IconCheck size={14} stroke={iconStroke} aria-hidden="true" />
            Resolve
          </button>
        ) : (
          <span className="text-xs text-restro-text">
            {message.resolved_by ? `by ${message.resolved_by}` : "—"}
          </span>
        ),
    },
  ];

  const openCount = Number(badge?.count) || 0;

  const body = (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight text-foreground">
            Kitchen messages
            {openCount > 0 ? (
              <span className="rounded-full bg-restro-green-10 px-2 py-0.5 text-xs font-bold text-restro-green">
                {openCount} open
              </span>
            ) : null}
          </h1>
          <p className="mt-1 text-sm text-restro-text">
            Keep the floor informed about delays, stock issues and ready orders.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => Promise.all([mutate(), mutateBadge()])}
            className="inline-flex items-center gap-2 rounded-xl border border-restro-border-green px-3 py-2 text-sm font-semibold text-restro-text transition hover:bg-restro-button-hover"
          >
            <IconRefresh size={16} stroke={iconStroke} aria-hidden="true" />
            Refresh
          </button>
          <button
            type="button"
            onClick={openCompose}
            className="inline-flex items-center gap-2 rounded-xl border border-restro-border-green bg-restro-green px-4 py-2 text-sm font-bold text-white transition hover:bg-restro-green-button-hover"
          >
            <IconPlus size={18} stroke={iconStroke} aria-hidden="true" />
            Send message
          </button>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap gap-2">
        {FILTERS.map((entry) => (
          <button
            key={entry.value || "all"}
            type="button"
            onClick={() => setFilter(entry.value)}
            aria-pressed={filter === entry.value}
            className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green ${
              filter === entry.value
                ? "border-restro-green bg-restro-green text-white"
                : "border-restro-border-green bg-background text-restro-text"
            }`}
          >
            {entry.label}
          </button>
        ))}
      </div>

      {isLoading ? (
        <LoadingState label="Loading kitchen messages…" />
      ) : error ? (
        <ErrorState
          title="Could not load kitchen messages"
          description={error?.response?.data?.message || null}
          onRetry={mutate}
        />
      ) : messages.length === 0 ? (
        <EmptyState
          icon={<IconMessageCircle size={40} stroke={iconStroke} className="text-restro-text opacity-50" />}
          title={filter === "open" ? "No open messages" : "No messages in this filter"}
          description="Messages the kitchen sends to the floor show up here."
          action={
            <button
              type="button"
              onClick={openCompose}
              className="rounded-xl bg-restro-green px-4 py-2 text-sm font-bold text-white"
            >
              Send message
            </button>
          }
        />
      ) : (
        <DataTable
          columns={columns}
          rows={messages}
          rowKey="id"
          searchable={false}
          pageSize={25}
          caption="Kitchen messages"
        />
      )}

      <Modal
        open={composeOpen}
        onClose={() => setComposeOpen(false)}
        title="Send a kitchen message"
        description="Target the waiter of an order or broadcast to the whole floor."
      >
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm font-semibold text-foreground">
              Order reference
              <input
                type="number"
                min="1"
                value={form.order_id}
                onChange={(event) =>
                  setForm({ ...form, order_id: event.target.value })
                }
                placeholder="Optional order id"
                className="rounded-xl border border-restro-border-green bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
              />
            </label>
            <label className="flex flex-col gap-1 text-sm font-semibold text-foreground">
              Severity
              <select
                value={form.severity}
                onChange={(event) =>
                  setForm({ ...form, severity: event.target.value })
                }
                className="rounded-xl border border-restro-border-green bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
              >
                <option value="info">Info</option>
                <option value="warning">Warning</option>
                <option value="critical">Critical</option>
              </select>
            </label>
          </div>

          <label className="flex items-center gap-2 text-sm text-foreground">
            <input
              type="checkbox"
              checked={form.broadcast}
              onChange={(event) =>
                setForm({ ...form, broadcast: event.target.checked })
              }
              className="checkbox checkbox-sm"
            />
            Broadcast to the whole floor
          </label>

          <label className="flex flex-col gap-1 text-sm font-semibold text-foreground">
            Target waiter
            <input
              type="text"
              value={form.to_username}
              onChange={(event) =>
                setForm({ ...form, to_username: event.target.value })
              }
              disabled={form.broadcast}
              placeholder="Waiter username (optional)"
              className="rounded-xl border border-restro-border-green bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-restro-green disabled:opacity-50"
            />
          </label>

          <div className="flex flex-wrap gap-2">
            {QUICK_REASONS.map((reason) => (
              <button
                key={reason.label}
                type="button"
                onClick={() =>
                  setForm({ ...form, message: reason.text, severity: reason.severity })
                }
                className="rounded-lg border border-restro-border-green px-3 py-1.5 text-xs font-semibold text-restro-text transition hover:bg-restro-button-hover"
              >
                {reason.label}
              </button>
            ))}
          </div>

          <label className="flex flex-col gap-1 text-sm font-semibold text-foreground">
            Message
            <textarea
              rows={4}
              maxLength={500}
              value={form.message}
              onChange={(event) => setForm({ ...form, message: event.target.value })}
              placeholder="Delayed 15 min — the grill is backed up"
              className="rounded-xl border border-restro-border-green bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
            />
          </label>

          <p className="text-xs text-restro-text">
            Sender is recorded automatically. The message stays open until a waiter
            resolves it.
          </p>
        </div>

        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setComposeOpen(false)}
            className="rounded-xl border border-restro-border-green px-4 py-2 text-sm font-semibold text-restro-text transition hover:bg-restro-button-hover"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={send}
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-xl bg-restro-green px-4 py-2 text-sm font-bold text-white transition hover:bg-restro-green-button-hover disabled:opacity-50"
          >
            <IconSend size={16} stroke={iconStroke} aria-hidden="true" />
            Send
          </button>
        </div>
      </Modal>
    </>
  );

  if (embedded) return body;
  return <Page className="px-4 py-3">{body}</Page>;
}
