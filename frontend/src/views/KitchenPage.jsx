import React, { useContext, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import Page from "../components/Page";
import { iconStroke } from "../config/config";
import {
  IconArmchair,
  IconBoxSeam,
  IconCheck,
  IconChecks,
  IconClock,
  IconRefresh,
  IconX,
  IconRotateClockwise,
  IconListCheck,
} from "@tabler/icons-react";
import { toast } from "react-hot-toast";
import { SocketContext } from "../contexts/SocketContext";
import { initSocket } from "../utils/socket";
import { getUserDetailsInLocalStorage } from "../helpers/UserDetails";
import { useTheme } from "../contexts/ThemeContext";
import i18n from "../i18n.js";
import { registerKitchenTranslations } from "../i18n/features/kitchen";
import KitchenStationsPage from "./features/kitchen/KitchenStationsPage";
import PrintJobsPage from "./features/kitchen/PrintJobsPage";
import PrintTemplatesPage from "./features/kitchen/PrintTemplatesPage";
import PrintersManager from "./features/kitchen/PrintersManager";
import KdsSettingsPage from "./features/kitchen/KdsSettingsPage";
import {
  completeAllOpen,
  markAllServed,
  recallKot,
  updateKotStatus,
  useKdsBoard,
  useKdsSettings,
  useKotAnalytics,
  useKotTally,
  useStations,
} from "./features/kitchen/kitchenApi";

registerKitchenTranslations(i18n);

const TABS = [
  { key: "board", label: "kitchen.kds.board" },
  { key: "tally", label: "kitchen.kds.tally" },
  { key: "stations", label: "kitchen.kds.stations_manager" },
  { key: "printers", label: "kitchen.printers_page.title" },
  { key: "jobs", label: "kitchen.print_jobs_page.title" },
  { key: "templates", label: "kitchen.templates_page.title" },
  { key: "settings", label: "kitchen.kds.station_settings" },
];

/**
 * Format an elapsed number of seconds as mm:ss.
 */
function formatElapsed(seconds) {
  if (seconds === null || seconds === undefined) return "00:00";
  const total = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
}

export default function KitchenPage() {
  const { t } = useTranslation();
  const user = getUserDetailsInLocalStorage();
  const { socket, isSocketConnected } = useContext(SocketContext);
  const { theme } = useTheme();

  const [tab, setTab] = useState("board");
  const [stationId, setStationId] = useState(null);
  const [now, setNow] = useState(() => Date.now());

  const { data: stations } = useStations();
  const { data: batches, isLoading, mutate } = useKdsBoard(stationId);
  const { data: analytics } = useKotAnalytics(stationId);
  const { data: tally } = useKotTally(stationId);
  const { data: settings } = useKdsSettings(stationId);

  const announcedRef = useRef(new Set());
  const knownStatusRef = useRef(new Map());
  const pendingRef = useRef(new Set());
  const [pending, setPending] = useState(new Set());

  const warnMinutes = Number(settings?.wait_warn_minutes ?? 10);
  const criticalMinutes = Number(settings?.wait_critical_minutes ?? 20);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const stationList = useMemo(() => (Array.isArray(stations) ? stations : []), [stations]);
  const ticketList = useMemo(() => (Array.isArray(batches) ? batches : []), [batches]);
  const tallyList = useMemo(() => (Array.isArray(tally) ? tally : []), [tally]);

  /* Live timers: the elapsed time is recomputed every second on the client. */
  const elapsedOf = (ticket) => {
    if (!ticket?.sent_at) return 0;
    const sent = new Date(ticket.sent_at).getTime();
    if (Number.isNaN(sent)) return 0;
    return Math.max(0, Math.round((now - sent) / 1000));
  };

  const levelOf = (elapsed) => {
    if (elapsed >= criticalMinutes * 60) return "critical";
    if (elapsed >= warnMinutes * 60) return "warn";
    return "normal";
  };

  /* Speak the ticket when it becomes ready (browser speech synthesis). */
  useEffect(() => {
    if (!settings?.voice_announcements) return;
    if (typeof window === "undefined" || !window.speechSynthesis) return;

    for (const ticket of ticketList) {
      const previous = knownStatusRef.current.get(ticket.id);
      knownStatusRef.current.set(ticket.id, ticket.status);

      if (previous && previous !== "ready" && ticket.status === "ready") {
        const target = ticket.table_title || ticket.customer_name || ticket.token_no || "";
        const utterance = new SpeechSynthesisUtterance(
          `${t("kitchen.kds.voice_announcement")} ${target}`
        );
        utterance.lang = i18n.language || "en-US";
        window.speechSynthesis.speak(utterance);
      }
    }
  }, [ticketList, settings, t]);

  useEffect(() => {
    _initSocket();

    return () => {
      socket?.off("new_order");
      socket?.off("order_update");
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const _initSocket = () => {
    const audio = new Audio("/new_order_sound.mp3");
    const onNewOrder = () => {
      if (settings?.sound_enabled !== false) {
        audio.play().catch(() => {});
      }
      mutate();
    };

    if (isSocketConnected) {
      socket.emit("authenticate", user.tenant_id);
      socket.on("new_order", onNewOrder);
      socket.on("order_update", () => mutate());
    } else {
      initSocket();
      socket.emit("authenticate", user.tenant_id);
      socket.on("new_order", onNewOrder);
      socket.on("order_update", () => mutate());
    }
  };

  const onStatus = async (ticket, status) => {
    const key = `${ticket.id}:${status}`;
    if (pendingRef.current.has(key)) return;
    pendingRef.current.add(key);
    setPending(new Set(pendingRef.current));
    try {
      await updateKotStatus(ticket.id, status);
      await mutate();
    } catch (error) {
      console.error(error);
      toast.error(error?.response?.data?.message || t("kitchen.error_processing_request"));
    } finally {
      pendingRef.current.delete(key);
      setPending(new Set(pendingRef.current));
    }
  };

  const onRecall = async (ticket) => {
    const key = `${ticket.id}:recall`;
    if (pendingRef.current.has(key)) return;
    pendingRef.current.add(key);
    setPending(new Set(pendingRef.current));
    try {
      await recallKot(ticket.id, t("kitchen.kds.recall"));
      toast.success(t("kitchen.kds.recall"));
      await mutate();
    } catch (error) {
      console.error(error);
      toast.error(error?.response?.data?.message || t("kitchen.error_processing_request"));
    } finally {
      pendingRef.current.delete(key);
      setPending(new Set(pendingRef.current));
    }
  };

  const onBulk = async (action) => {
    if (!stationId) {
      toast.error(t("kitchen.error_processing_request"));
      return;
    }
    const key = `bulk:${action}`;
    if (pendingRef.current.has(key)) return;
    pendingRef.current.add(key);
    setPending(new Set(pendingRef.current));
    try {
      if (action === "complete") await completeAllOpen(stationId);
      if (action === "serve") await markAllServed(stationId);
      await mutate();
    } catch (error) {
      console.error(error);
      toast.error(error?.response?.data?.message || t("kitchen.error_processing_request"));
    } finally {
      pendingRef.current.delete(key);
      setPending(new Set(pendingRef.current));
    }
  };

  const avgPrepSeconds = analytics?.avg_prep_seconds;

  const borderClass = (level) => {
    if (level === "critical") return "border-red-500";
    if (level === "warn") return "border-amber-500";
    return "border-restro-border-green";
  };

  const renderTicket = (ticket) => {
    const elapsed = elapsedOf(ticket);
    const level = levelOf(elapsed);
    const isRush = ticket.priority === "rush";
    const closed = ["served", "cancelled", "recalled"].includes(ticket.status);

    return (
      <div
        key={ticket.id}
        className={`border rounded-2xl px-4 py-5 flex flex-col ${borderClass(level)} ${
          closed ? "opacity-60" : ""
        }`}
      >
        <div className="flex items-center flex-col md:flex-row md:justify-between text-center gap-2">
          <div className="flex items-center gap-2">
            <div className="flex w-12 h-12 rounded-full items-center justify-center bg-restro-gray text-restro-text">
              {ticket.delivery_type === "dinein" ? (
                <IconArmchair size={24} stroke={iconStroke} />
              ) : (
                <IconBoxSeam size={24} stroke={iconStroke} />
              )}
            </div>
            <div className="text-left">
              <p className="font-bold">
                {ticket.table_id
                  ? ticket.table_title
                  : new String(`${ticket.delivery_type || ""} ${ticket.customer_type || ""}`).toUpperCase()}
              </p>
              <p className="text-sm">
                {ticket.kot_number} {isRush && <span className="badge badge-error badge-sm">{t("kitchen.kds.rush")}</span>}
              </p>
            </div>
          </div>
          <div className="text-end">
            <p className="font-bold">
              {t("kitchen.token")} {ticket.token_no ?? "-"}
            </p>
            <p
              className={`text-sm font-mono ${
                level === "critical"
                  ? "text-red-500"
                  : level === "warn"
                    ? "text-amber-500"
                    : "text-gray-500"
              }`}
            >
              {formatElapsed(elapsed)}
            </p>
          </div>
        </div>

        <div className="mt-4 flex flex-col divide-y dark:divide-restro-gray">
          {(ticket.items || []).map((item, index) => (
            <div key={item.id || index} className="flex items-center gap-2 py-2">
              {item.status === "preparing" && <IconClock stroke={iconStroke} className="text-amber-500" />}
              {item.status === "ready" && <IconCheck stroke={iconStroke} className="text-green-500" />}
              {item.status === "served" && <IconChecks stroke={iconStroke} className="text-green-500" />}
              {item.status === "cancelled" && <IconX stroke={iconStroke} className="text-red-500" />}

              <div className="flex-1">
                <p>
                  {item.title} {item.variant_title} x {item.quantity}
                </p>
                {Array.isArray(item.addons) && item.addons.length > 0 && (
                  <p className="text-sm text-gray-700 dark:text-white">
                    {t("kitchen.notes")} {item.addons.join(", ")}
                  </p>
                )}
                {item.notes && (
                  <p className="text-sm text-gray-700 dark:text-white">
                    {t("kitchen.notes")} {item.notes}
                  </p>
                )}
              </div>

              {!closed && (
                <div className="flex gap-2">
                  {ticket.status === "pending" && (
                    <button
                      disabled={pending.has(`${ticket.id}:preparing`)}
                      onClick={() => onStatus(ticket, "preparing")}
                      className="btn btn-sm border transition active:scale-95 hover:shadow-lg rounded-lg border-restro-border-green text-restro-text hover:bg-restro-button-hover disabled:opacity-50"
                    >
                      {t("kitchen.kds.start_preparing")}
                    </button>
                  )}
                  {(ticket.status === "pending" || ticket.status === "preparing") && (
                    <button
                      disabled={pending.has(`${ticket.id}:ready`)}
                      onClick={() => onStatus(ticket, "ready")}
                      className="btn btn-sm border transition active:scale-95 hover:shadow-lg rounded-lg border-restro-border-green text-restro-text hover:bg-restro-button-hover disabled:opacity-50"
                    >
                      {t("kitchen.kds.mark_ready")}
                    </button>
                  )}
                  {ticket.status === "ready" && (
                    <button
                      disabled={pending.has(`${ticket.id}:served`)}
                      onClick={() => onStatus(ticket, "served")}
                      className="btn btn-sm border transition active:scale-95 hover:shadow-lg rounded-lg border-restro-border-green text-restro-text hover:bg-restro-button-hover disabled:opacity-50"
                    >
                      {t("kitchen.kds.mark_served")}
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>

        {!closed && (
          <div className="mt-3 flex justify-end">
            <button
              disabled={pending.has(`${ticket.id}:recall`)}
              onClick={() => onRecall(ticket)}
              className="btn btn-xs border border-amber-500 text-amber-500 bg-transparent disabled:opacity-50"
              title={t("kitchen.kds.recall")}
            >
              <IconRotateClockwise size={14} stroke={iconStroke} /> {t("kitchen.kds.recall")}
            </button>
          </div>
        )}
      </div>
    );
  };

  const renderBoard = () => (
    <>
      {/* station tabs */}
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          onClick={() => setStationId(null)}
          className={`btn btn-sm ${
            stationId === null ? "btn-primary" : "border border-restro-border-green bg-transparent"
          }`}
        >
          {t("kitchen.kds.all_stations")}
        </button>
        {stationList.map((station) => (
          <button
            key={station.id}
            onClick={() => setStationId(station.id)}
            className={`btn btn-sm ${
              Number(stationId) === Number(station.id)
                ? "btn-primary"
                : "border border-restro-border-green bg-transparent"
            }`}
            style={station.color ? { borderColor: station.color } : undefined}
          >
            {station.name}
            {!!station.is_default && <span className="badge badge-xs badge-success ml-2">â˜…</span>}
          </button>
        ))}
      </div>

      {/* metrics + bulk actions */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-4 text-sm">
          <span>
            {t("kitchen.kds.tickets_count")}: <b>{ticketList.length}</b>
          </span>
          <span>
            {t("kitchen.kds.avg_prep_time")}:{" "}
            <b>{avgPrepSeconds ? formatElapsed(avgPrepSeconds) : "-"}</b>
          </span>
        </div>
        <div className="flex gap-2">
          <button
            disabled={pending.has("bulk:complete")}
            onClick={() => onBulk("complete")}
            className="btn btn-sm border border-restro-border-green bg-transparent disabled:opacity-50"
          >
            <IconListCheck size={16} stroke={iconStroke} /> {t("kitchen.kds.complete_all")}
          </button>
          <button
            disabled={pending.has("bulk:serve")}
            onClick={() => onBulk("serve")}
            className="btn btn-sm border border-restro-border-green bg-transparent disabled:opacity-50"
          >
            <IconChecks size={16} stroke={iconStroke} /> {t("kitchen.kds.serve_all")}
          </button>
        </div>
      </div>

      {isLoading && <p className="mt-4">{t("kitchen.loading_message")}</p>}

      {!isLoading && ticketList.length === 0 && (
        <div className="w-full h-[calc(100vh-25vh)] flex gap-4 flex-col items-center justify-center">
          <img
            src="/assets/illustrations/kitchen-order-not-found.webp"
            alt={t("kitchen.no_orders_img_alt")}
            className="w-1/2 md:w-60"
          />
          <p className="text-gray-400 text-center">{t("kitchen.kds.no_tickets")}</p>
          <p className="text-gray-400 text-center text-sm">{t("kitchen.kds.no_tickets_hint")}</p>
        </div>
      )}

      {ticketList.length > 0 && (
        <div className="mt-6 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-4">
          {ticketList.map(renderTicket)}
        </div>
      )}
    </>
  );

  const renderTally = () => (
    <div className="mt-6 overflow-x-auto">
      {tallyList.length === 0 ? (
        <div className="text-sm text-gray-500">{t("kitchen.print_jobs_page.no_jobs")}</div>
      ) : (
        <table className="table table-sm">
          <thead>
            <tr>
              <th>{t("kitchen.templates_page.name")}</th>
              <th>{t("kitchen.kds.tickets_count")}</th>
              <th>{t("kitchen.kds.mark_ready")}</th>
              <th>{t("kitchen.kds.mark_served")}</th>
            </tr>
          </thead>
          <tbody>
            {tallyList.map((row) => (
              <tr key={`${row.menu_item_id}-${row.variant_title || ""}`}>
                <td>
                  {row.title} {row.variant_title ? `(${row.variant_title})` : ""}
                </td>
                <td>{row.total_quantity}</td>
                <td>{row.ready_count}</td>
                <td>{row.served_count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );

  return (
    <Page>
      <div className="flex items-center gap-6 flex-wrap">
        <h3 className="text-3xl font-light">{t("kitchen.title")}</h3>
        {tab === "board" && (
          <button
            onClick={() => mutate()}
            className={`dark:rounded-lg border-none b shadow-none transition active:scale-95 text-gray-500 px-2 py-1 flex items-center gap-1 ${
              theme === "dark"
                ? "bg-restro-bg-seconday-dark-mode hover:bg-restro-bg-hover-dark-mode text-white"
                : "bg-gray-50 hover:bg-gray-100 rounded-lg"
            }`}
          >
            <IconRefresh size={22} stroke={iconStroke} /> {t("kitchen.kds.refresh")}
          </button>
        )}
      </div>

      <div className="mt-4 flex flex-wrap gap-2 border-b border-restro-border-green pb-3">
        {TABS.map((entry) => (
          <button
            key={entry.key}
            onClick={() => setTab(entry.key)}
            className={`btn btn-xs ${
              tab === entry.key ? "btn-primary" : "border border-restro-border-green bg-transparent"
            }`}
          >
            {t(entry.label)}
          </button>
        ))}
      </div>

      {tab === "board" && renderBoard()}
      {tab === "tally" && renderTally()}
      {tab === "stations" && <KitchenStationsPage />}
      {tab === "printers" && <PrintersManager />}
      {tab === "jobs" && <PrintJobsPage />}
      {tab === "templates" && <PrintTemplatesPage />}
      {tab === "settings" && <KdsSettingsPage />}
    </Page>
  );
}
