/**
 * The takeaway board (6.17).
 *
 * The takeaway orders of the day, walked along the board by their state:
 * new → preparing → ready → collected. The "ready" orders are the ones the
 * customer is waiting for, so they float to the top of every column and the
 * "mark collected" hand-over lives there.
 *
 * The packaging charge of the takeaway channel is shown next to the menu.
 *
 * The board can hold hundreds of orders, so the lists are windowed grids: only
 * the visible rows are rendered and each board can be driven with the keyboard
 * (the arrow keys move from row to row, Enter activates).
 */

import React, { useMemo, useState } from "react";
import { IconCheck, IconClock, IconPhone, IconShoppingBag, IconUser } from "@tabler/icons-react";
import toast from "react-hot-toast";
import Page from "../../../components/Page";
import { EmptyState, ErrorState, LoadingState } from "../../../components/ui";
import { iconStroke } from "../../../config/config";
import { useChannelsTranslation } from "../../../i18n/features/channels";
import { useTakeawayMenu, useTakeawayOrders, updateTakeawayOrderState } from "./api";
import { formatPickupValue } from "../guest/takeawayHelpers";
import VirtualTable from "../../../components/ui/VirtualTable";
import useBrandPaletteVars from "../../../components/pos/brandPalette";

/** The columns of the board, in the order the orders walk through them. */
const BOARD_STATES = ["new", "preparing", "ready", "collected"];

export default function TakeawayBoardPage({ embedded = false }) {
  const { t } = useChannelsTranslation();
  const { data: orders, error, isLoading, mutate } = useTakeawayOrders();
  const { data: takeaway } = useTakeawayMenu();
  // The brand palette as CSS variables (18.7).
  useBrandPaletteVars();
  const [moving, setMoving] = useState(null);

  /** The orders of one board column, ready ones first. */
  const byState = useMemo(() => {
    const buckets = Object.fromEntries(BOARD_STATES.map((state) => [state, []]));
    for (const order of Array.isArray(orders) ? orders : []) {
      const state = BOARD_STATES.includes(order.board_state) ? order.board_state : "new";
      buckets[state].push(order);
    }
    for (const state of BOARD_STATES) {
      buckets[state].sort(
        (a, b) => new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime()
      );
    }
    return buckets;
  }, [orders]);

  /** Move an order one step along the board. */
  const advance = async (order, state, label) => {
    setMoving(order.id);
    try {
      await updateTakeawayOrderState(order.id, state);
      toast.success(label);
      mutate();
    } catch (err) {
      toast.error(err?.response?.data?.message || t("channels.common.load_error"));
    } finally {
      setMoving(null);
    }
  };

  const columns = useMemo(
    () => [
      {
        key: "token_no",
        header: t("channels.takeaway.order"),
        width: "8rem",
        render: (order) => (
          <span className="flex items-center gap-2 font-bold text-foreground">
            <IconShoppingBag size={16} stroke={iconStroke} aria-hidden="true" />
            #{order.token_no ?? order.id}
          </span>
        ),
      },
      {
        key: "customer",
        header: t("channels.takeaway.customer"),
        width: "9rem",
        render: (order) => {
          const name = order.customer_name || order.customer?.name || order.name || "—";
          return (
            <span className="flex items-center gap-1.5">
              <IconUser size={14} stroke={iconStroke} aria-hidden="true" className="shrink-0" />
              <span className="truncate">{name}</span>
            </span>
          );
        },
      },
      {
        key: "phone",
        header: t("channels.takeaway.phone"),
        width: "9rem",
        render: (order) => {
          const phone = order.customer_phone || order.customer?.phone || order.phone || "—";
          return (
            <span className="flex items-center gap-1.5">
              <IconPhone size={14} stroke={iconStroke} aria-hidden="true" className="shrink-0" />
              <span className="truncate">{phone}</span>
            </span>
          );
        },
      },
      {
        key: "pickup_time",
        header: t("channels.takeaway.pickup_time"),
        width: "12rem",
        render: (order) => {
          const pickup = order.pickup_time ?? order.pickup_at ?? order.pickupTime ?? null;
          return (
            <span className="flex items-center gap-1.5">
              <IconClock size={14} stroke={iconStroke} aria-hidden="true" className="shrink-0" />
              <span className="truncate">{formatPickupValue(pickup)}</span>
            </span>
          );
        },
      },
      {
        key: "eta",
        header: t("channels.takeaway.eta"),
        width: "12rem",
        render: (order) => {
          const eta = order.eta ?? order.promised_ready ?? order.ready_by ?? order.ready_at ?? null;
          return (
            <span className="flex items-center gap-1.5">
              <IconClock size={14} stroke={iconStroke} aria-hidden="true" className="shrink-0" />
              <span className="truncate">{formatPickupValue(eta)}</span>
            </span>
          );
        },
      },
      {
        key: "source",
        header: t("channels.takeaway.channel"),
        width: "7rem",
        render: (order) => (order.source === "kiosk" ? t("channels.kiosk.title") : t("channels.takeaway.title")),
      },
      {
        key: "item_count",
        header: t("channels.takeaway.items"),
        width: "7rem",
        render: (order) => `${order.item_count} ${t("channels.takeaway.items")}`,
      },
      {
        key: "amount",
        header: t("channels.common.amount"),
        align: "right",
        width: "8rem",
        render: (order) => Number(order.amount || 0).toFixed(2),
      },
      {
        key: "created_at",
        header: t("channels.takeaway.placed"),
        width: "12rem",
        render: (order) =>
          order.created_at ? new Date(order.created_at).toLocaleString() : "—",
      },
      {
        key: "actions",
        header: t("channels.common.actions"),
        width: "14rem",
        render: (order) => {
          if (order.board_state === "ready") {
            return (
              <button
                type="button"
                disabled={moving === order.id}
                onClick={(event) => {
                  event.stopPropagation();
                  advance(order, "collected", t("channels.takeaway.collected_toast"));
                }}
                className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold text-white transition focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 disabled:opacity-50 motion-reduce:transition-none"
                style={{ background: "var(--brand-primary-action, #16a34a)", color: "var(--brand-on-primary, #ffffff)" }}
              >
                <IconCheck size={14} stroke={iconStroke} aria-hidden="true" />
                {t("channels.takeaway.mark_collected")}
              </button>
            );
          }
          if (order.board_state === "new") {
            return (
              <button
                type="button"
                disabled={moving === order.id}
                onClick={(event) => {
                  event.stopPropagation();
                  advance(order, "preparing", t("channels.takeaway.preparing_toast"));
                }}
                className="rounded-lg border border-restro-border-green px-3 py-1.5 text-xs font-semibold text-restro-text transition hover:bg-restro-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green disabled:opacity-50 motion-reduce:transition-none"
              >
                {t("channels.takeaway.start_preparing")}
              </button>
            );
          }
          if (order.board_state === "preparing") {
            return (
              <button
                type="button"
                disabled={moving === order.id}
                onClick={(event) => {
                  event.stopPropagation();
                  advance(order, "ready", t("channels.takeaway.ready_toast"));
                }}
                className="rounded-lg border border-restro-border-green px-3 py-1.5 text-xs font-semibold text-restro-text transition hover:bg-restro-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green disabled:opacity-50 motion-reduce:transition-none"
              >
                {t("channels.takeaway.mark_ready")}
              </button>
            );
          }
          return <span className="text-xs text-restro-text">{t("channels.takeaway.collected")}</span>;
        },
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, moving]
  );

  const body = (
    <>
      <div className="mb-4">
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground">
          {t("channels.takeaway.title")}
        </h1>
        <p className="mt-1 text-sm text-restro-text">{t("channels.takeaway.subtitle")}</p>
      </div>

      {takeaway?.menu ? (
        <p className="mb-4 text-sm text-restro-text">
          {t("channels.takeaway.menu")}: <strong>{takeaway.menu.name}</strong>
          {Number(takeaway.packing_charge) > 0 ? (
            <>
              {" — "}
              {t("channels.takeaway.packing_charge")}: {Number(takeaway.packing_charge).toFixed(2)}
            </>
          ) : null}
        </p>
      ) : null}

      {isLoading ? (
        <LoadingState label={t("channels.common.loading")} />
      ) : error ? (
        <ErrorState
          title={t("channels.common.load_error")}
          description={error?.response?.data?.message || null}
          onRetry={mutate}
        />
      ) : (orders || []).length === 0 ? (
        <EmptyState title={t("channels.takeaway.empty")} />
      ) : (
        <div className="flex flex-col gap-4">
          {BOARD_STATES.map((state) => (
            <section
              key={state}
              aria-labelledby={`takeaway-board-${state}`}
              className="flex flex-col gap-2"
            >
              <div className="flex items-center justify-between">
                <h2
                  id={`takeaway-board-${state}`}
                  className="rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wide"
                  style={{
                    background: state === "ready" ? "var(--brand-primary-light, #dcfce7)" : "rgba(127,127,127,0.12)",
                    color: "var(--brand-primary-dark, #14532d)",
                  }}
                >
                  {t(`channels.takeaway.state_${state}`)} ({byState[state].length})
                </h2>
              </div>
              {byState[state].length === 0 ? (
                <p className="rounded-xl border border-dashed border-restro-border-green px-4 py-3 text-sm text-restro-text">
                  {t("channels.takeaway.empty_state")}
                </p>
              ) : (
                <VirtualTable
                  rows={byState[state]}
                  columns={columns}
                  rowKey="id"
                  height={Math.max(120, Math.min(320, byState[state].length * 56 + 16))}
                  rowHeight={56}
                  ariaLabel={`${t("channels.takeaway.title")} — ${t(`channels.takeaway.state_${state}`)}`}
                  emptyMessage={t("channels.takeaway.empty_state")}
                />
              )}
            </section>
          ))}
        </div>
      )}
    </>
  );

  if (embedded) return body;
  return <Page className="px-4 py-3">{body}</Page>;
}
