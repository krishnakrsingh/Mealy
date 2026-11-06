import React, { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { IconArrowDown, IconArrowUp, IconLayoutDashboard, IconRestore } from "@tabler/icons-react";
import Page from "../../../components/Page";
import { EmptyState, ErrorState, LoadingState } from "./StateBlocks";
import { resetDashboardLayout, saveDashboardLayout, useDashboardLayout } from "./api";

/**
 * The static widget catalogue shown in the customizer.
 *
 * The ids match the server-side catalogue in
 * `backend/src/services/dashboard_layout.service.js`; the
 * server is the source of truth and silently reconciles a saved layout with
 * the catalogue, so a widget that disappears from the product never breaks a
 * saved layout.
 */
const WIDGETS = [
  { id: "sales_summary", label: "Sales summary" },
  { id: "orders_today", label: "Orders today" },
  { id: "top_items", label: "Top selling items" },
  { id: "live_orders", label: "Live orders" },
  { id: "payment_mix", label: "Payment mix" },
  { id: "low_stock", label: "Low stock alerts" },
  { id: "staff_on_shift", label: "Staff on shift" },
  { id: "reservations_upcoming", label: "Upcoming reservations" },
  { id: "revenue_trend", label: "Revenue trend" },
  { id: "daily_target", label: "Daily target" },
];

const SIZES = ["sm", "md", "lg", "xl"];

/**
 * The dashboard customizer: toggle, reorder, resize and hide the dashboard
 * widgets, then save the layout for the signed-in user only.
 */
export default function CustomizerPage() {
  const { data, error, isLoading, mutate } = useDashboardLayout();
  const [widgets, setWidgets] = useState([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (data?.layout?.widgets) {
      setWidgets(data.layout.widgets);
      setDirty(false);
    }
  }, [data]);

  const move = (index, offset) => {
    setWidgets((current) => {
      const next = [...current];
      const target = index + offset;
      if (target < 0 || target >= next.length) return current;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
    setDirty(true);
  };

  const setSize = (index, size) => {
    setWidgets((current) =>
      current.map((widget, i) => (i === index ? { ...widget, size } : widget))
    );
    setDirty(true);
  };

  const toggleHidden = (index) => {
    setWidgets((current) =>
      current.map((widget, i) => (i === index ? { ...widget, hidden: !widget.hidden } : widget))
    );
    setDirty(true);
  };

  const save = async () => {
    setBusy(true);
    try {
      await saveDashboardLayout({ widgets });
      toast.success("Layout saved");
      await mutate();
    } catch (err) {
      toast.error(err?.response?.data?.message || "The layout could not be saved");
    } finally {
      setBusy(false);
    }
  };

  const restore = async () => {
    setBusy(true);
    try {
      await resetDashboardLayout();
      toast.success("Layout restored to the default");
      const defaultWidgets = WIDGETS.map((widget) => ({
        id: widget.id,
        size: "md",
        hidden: false,
      }));
      setWidgets(defaultWidgets);
      setDirty(false);
      await mutate();
    } catch (err) {
      toast.error(err?.response?.data?.message || "The layout could not be reset");
    } finally {
      setBusy(false);
    }
  };

  if (isLoading) {
    return (
      <Page className="px-8 py-6">
        <LoadingState label="Loading your layout..." />
      </Page>
    );
  }

  if (error) {
    return (
      <Page className="px-8 py-6">
        <ErrorState message="The layout could not be loaded." onRetry={mutate} />
      </Page>
    );
  }

  return (
    <Page className="px-8 py-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-restro-text">Dashboard customizer</h3>
          <p className="mt-1 text-sm text-restro-gray">
            Choose the widgets of your dashboard, order them and hide the ones you do not need.
            The layout is saved for your account only.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={restore}
            disabled={busy}
            className="flex items-center gap-2 rounded-lg border border-restro-border-green px-4 py-2 text-sm text-restro-gray transition hover:bg-restro-button-hover disabled:opacity-50"
          >
            <IconRestore size={16} />
            Restore default
          </button>
          <button
            type="button"
            onClick={save}
            disabled={busy || !dirty}
            className="rounded-lg bg-restro-green px-4 py-2 text-sm font-medium text-white transition hover:opacity-90 disabled:opacity-50"
          >
            {busy ? "Saving..." : dirty ? "Save layout" : "Saved"}
          </button>
        </div>
      </div>

      {!widgets.length ? (
        <EmptyState message="No widgets yet." icon={IconLayoutDashboard} />
      ) : (
        <ul className="mt-6 space-y-3">
          {widgets.map((widget, index) => {
            const label = WIDGETS.find((entry) => entry.id === widget.id)?.label || widget.id;
            return (
              <li
                key={widget.id}
                className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-restro-border-green p-4"
              >
                <div className="flex items-center gap-3">
                  <div className="flex flex-col">
                    <button
                      type="button"
                      onClick={() => move(index, -1)}
                      disabled={index === 0}
                      title="Move up"
                      className="rounded p-1 text-restro-gray transition hover:bg-restro-button-hover disabled:opacity-30"
                    >
                      <IconArrowUp size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => move(index, 1)}
                      disabled={index === widgets.length - 1}
                      title="Move down"
                      className="rounded p-1 text-restro-gray transition hover:bg-restro-button-hover disabled:opacity-30"
                    >
                      <IconArrowDown size={14} />
                    </button>
                  </div>
                  <div>
                    <p className={`font-medium ${widget.hidden ? "text-restro-gray line-through" : "text-restro-text"}`}>
                      {label}
                    </p>
                    <p className="text-xs text-restro-gray">
                      {widget.hidden ? "Hidden from your dashboard" : "Shown on your dashboard"}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-2 text-sm text-restro-gray">
                    Size
                    <select
                      value={widget.size || "md"}
                      onChange={(event) => setSize(index, event.target.value)}
                      className="rounded-lg border border-restro-border-green bg-white px-2 py-1 text-sm text-restro-text"
                    >
                      {SIZES.map((size) => (
                        <option key={size} value={size}>
                          {size.toUpperCase()}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 text-sm text-restro-gray">
                    <input
                      type="checkbox"
                      checked={!widget.hidden}
                      onChange={() => toggleHidden(index)}
                      className="checkbox checkbox-sm checkbox-success"
                    />
                    Shown
                  </label>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Page>
  );
}
