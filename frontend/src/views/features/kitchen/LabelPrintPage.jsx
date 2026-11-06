/**
 * Label printing — pick a label template, choose inventory items, set a
 * quantity per item and queue the label print jobs.
 */

import React, { useMemo, useState } from "react";
import {
  IconInbox,
  IconPrinter,
  IconRefresh,
  IconTag,
  IconTrash,
} from "@tabler/icons-react";
import Page from "../../../components/Page";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  SearchInput,
  StatusBadge,
} from "../../../components/ui";
import { iconStroke } from "../../../config/config";
import { useTenantCurrency } from "../../../helpers/TenantCurrencyProvider";
import toast from "react-hot-toast";
import {
  printLabelTemplate,
  useLabelInventoryItems,
  useLabelTemplates,
} from "./api";

const apiError = (error, fallback) =>
  error?.response?.data?.message || error?.message || fallback;

export default function LabelPrintPage({ embedded = false }) {
  const currency = useTenantCurrency();
  const {
    data: templates,
    error: templatesError,
    isLoading: templatesLoading,
    mutate: mutateTemplates,
  } = useLabelTemplates(true);

  const [search, setSearch] = useState("");
  const {
    data: items,
    error: itemsError,
    isLoading: itemsLoading,
    mutate: mutateItems,
  } = useLabelInventoryItems(search);

  const [templateId, setTemplateId] = useState("");
  const [selected, setSelected] = useState({});
  const [busy, setBusy] = useState(false);
  const [jobs, setJobs] = useState([]);

  const selectedList = useMemo(() => Object.values(selected), [selected]);
  const totalLabels = useMemo(
    () =>
      selectedList.reduce(
        (sum, entry) => sum + Math.max(1, Number(entry.quantity) || 1),
        0
      ),
    [selectedList]
  );

  const toggleItem = (item) => {
    setSelected((current) => {
      const next = { ...current };
      if (next[item.id]) {
        delete next[item.id];
      } else {
        next[item.id] = { item, quantity: 1 };
      }
      return next;
    });
  };

  const setQuantity = (itemId, value) => {
    const quantity = Math.max(1, Math.min(200, Math.round(Number(value) || 1)));
    setSelected((current) =>
      current[itemId]
        ? { ...current, [itemId]: { ...current[itemId], quantity } }
        : current
    );
  };

  const removeSelected = (itemId) => {
    setSelected((current) => {
      const next = { ...current };
      delete next[itemId];
      return next;
    });
  };

  const submit = async () => {
    if (!templateId) {
      toast.error("Pick a label template first");
      return;
    }
    if (!selectedList.length) {
      toast.error("Choose at least one inventory item");
      return;
    }

    setBusy(true);
    let queued = 0;
    try {
      for (const entry of selectedList) {
        const payload = {
          data: {
            item_name: entry.item.title,
            price_minor: Math.round(Number(entry.item.cost_price || 0) * 100),
            barcode_value: entry.item.barcode || String(entry.item.id),
            currency,
            text: entry.item.title,
          },
          options: { cut: "none", feed: 2 },
        };
        const copies = Math.max(1, Number(entry.quantity) || 1);
        for (let copy = 0; copy < copies; copy += 1) {
          const response = await printLabelTemplate(Number(templateId), payload);
          const job = response?.data?.data;
          if (job) {
            queued += 1;
            setJobs((current) =>
              [{ ...job, item_name: entry.item.title }, ...current].slice(0, 25)
            );
          }
        }
      }
      toast.success(
        `${queued} label job${queued === 1 ? "" : "s"} queued`
      );
    } catch (error) {
      toast.error(apiError(error, "Could not queue the label print job"));
    } finally {
      setBusy(false);
    }
  };

  const latestJob = jobs[0] || null;
  const itemList = Array.isArray(items) ? items : [];

  const body = (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight text-foreground">
            <IconTag size={24} stroke={iconStroke} aria-hidden="true" />
            Print labels
          </h1>
          <p className="mt-1 text-sm text-restro-text">
            Choose a template, select inventory items and queue one label per copy.
          </p>
        </div>
        <button
          type="button"
          onClick={() => Promise.all([mutateTemplates(), mutateItems()])}
          className="inline-flex items-center gap-2 rounded-xl border border-restro-border-green px-3 py-2 text-sm font-semibold text-restro-text transition hover:bg-restro-button-hover"
        >
          <IconRefresh size={16} stroke={iconStroke} aria-hidden="true" />
          Refresh
        </button>
      </div>

      {templatesLoading ? (
        <LoadingState label="Loading label templates…" />
      ) : templatesError ? (
        <ErrorState
          title="Could not load label templates"
          description={templatesError?.response?.data?.message || null}
          onRetry={mutateTemplates}
        />
      ) : templates.length === 0 ? (
        <EmptyState
          title="No active label templates"
          description="Create a template in the label designer before printing."
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <div className="rounded-2xl border border-restro-border-green p-4">
              <label className="flex flex-col gap-1 text-sm font-semibold text-foreground">
                Label template
                <select
                  value={templateId}
                  onChange={(event) => setTemplateId(event.target.value)}
                  className="rounded-xl border border-restro-border-green bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
                >
                  <option value="">Pick a template</option>
                  {templates.map((template) => (
                    <option key={template.id} value={template.id}>
                      {template.name} · {template.paper_width_mm} ×{" "}
                      {template.paper_height_mm} mm
                      {Number(template.is_default) === 1 ? " · default" : ""}
                    </option>
                  ))}
                </select>
              </label>

              <div className="mt-4">
                <SearchInput
                  value={search}
                  onChange={setSearch}
                  placeholder="Search inventory items by name or barcode…"
                  ariaLabel="Search inventory items"
                />
              </div>

              <div className="mt-4">
                {itemsLoading ? (
                  <LoadingState label="Loading inventory items…" compact />
                ) : itemsError ? (
                  <ErrorState
                    title="Could not load inventory items"
                    description={itemsError?.response?.data?.message || null}
                    onRetry={mutateItems}
                  />
                ) : itemList.length === 0 ? (
                  <EmptyState
                    icon={<IconInbox size={40} stroke={iconStroke} className="text-restro-text opacity-50" />}
                    title="No inventory items found"
                    description={
                      search
                        ? "Try a different search term."
                        : "Add inventory items before printing labels."
                    }
                  />
                ) : (
                  <div className="flex max-h-96 flex-col gap-1 overflow-y-auto pr-1">
                    {itemList.map((item) => {
                      const checked = Boolean(selected[item.id]);
                      return (
                        <label
                          key={item.id}
                          className={`flex cursor-pointer items-start gap-3 rounded-xl border px-3 py-2 transition ${
                            checked
                              ? "border-restro-green bg-restro-green-10"
                              : "border-restro-border-green bg-background hover:bg-restro-bg-gray/40"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleItem(item)}
                            className="checkbox checkbox-sm mt-0.5"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-semibold text-foreground">
                              {item.title}
                            </span>
                            <span className="block text-xs text-restro-text">
                              {item.quantity ?? 0} {item.unit || "units"}
                              {item.barcode ? ` · ${item.barcode}` : ""}
                              {item.location_name ? ` · ${item.location_name}` : ""}
                            </span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-4">
            <div className="rounded-2xl border border-restro-border-green p-4">
              <div className="flex items-center justify-between">
                <p className="text-sm font-bold text-foreground">Selected items</p>
                <span className="text-xs text-restro-text">{totalLabels} labels</span>
              </div>

              {selectedList.length === 0 ? (
                <p className="mt-3 rounded-xl border border-dashed border-restro-border-green px-3 py-6 text-center text-sm text-restro-text">
                  Nothing selected yet.
                </p>
              ) : (
                <div className="mt-3 flex flex-col gap-2">
                  {selectedList.map((entry) => (
                    <div
                      key={entry.item.id}
                      className="rounded-xl border border-restro-border-green px-3 py-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-sm font-semibold text-foreground">
                          {entry.item.title}
                        </p>
                        <button
                          type="button"
                          onClick={() => removeSelected(entry.item.id)}
                          aria-label={`Remove ${entry.item.title}`}
                          className="rounded p-1 text-restro-red transition hover:bg-restro-button-hover"
                        >
                          <IconTrash size={14} stroke={iconStroke} aria-hidden="true" />
                        </button>
                      </div>
                      <label className="mt-2 flex items-center gap-2 text-xs font-semibold text-restro-text">
                        Copies
                        <input
                          type="number"
                          min="1"
                          max="200"
                          value={entry.quantity}
                          onChange={(event) =>
                            setQuantity(entry.item.id, event.target.value)
                          }
                          className="w-20 rounded-lg border border-restro-border-green bg-background px-2 py-1.5 text-sm tabular-nums text-foreground outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
                        />
                      </label>
                    </div>
                  ))}
                </div>
              )}

              <button
                type="button"
                onClick={submit}
                disabled={busy || !templateId || selectedList.length === 0}
                className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-restro-green px-4 py-2 text-sm font-bold text-white transition hover:bg-restro-green-button-hover disabled:opacity-50"
              >
                <IconPrinter size={16} stroke={iconStroke} aria-hidden="true" />
                {busy ? "Queueing…" : `Print ${totalLabels || ""} label${totalLabels === 1 ? "" : "s"}`}
              </button>
            </div>

            {latestJob ? (
              <div className="rounded-2xl border border-restro-border-green p-4">
                <p className="text-sm font-bold text-foreground">Latest job</p>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <span className="text-sm text-restro-text">
                    Job #{latestJob.id}
                    {latestJob.item_name ? ` · ${latestJob.item_name}` : ""}
                  </span>
                  <StatusBadge
                    domain="generic"
                    status={latestJob.status || "queued"}
                    label={latestJob.status || "queued"}
                  />
                </div>
                {latestJob.created_at ? (
                  <p className="mt-1 text-xs text-restro-text">
                    Queued {new Date(latestJob.created_at).toLocaleString()}
                  </p>
                ) : null}
                <p className="mt-1 text-xs text-restro-text">
                  The job is picked up by the printer or the browser print queue.
                </p>
              </div>
            ) : null}

            {jobs.length > 1 ? (
              <div className="rounded-2xl border border-restro-border-green p-4">
                <p className="text-sm font-bold text-foreground">Recent jobs</p>
                <div className="mt-2 flex max-h-64 flex-col gap-1 overflow-y-auto">
                  {jobs.map((job) => (
                    <div
                      key={`${job.id}-${job.item_name}`}
                      className="flex items-center justify-between gap-2 text-sm"
                    >
                      <span className="truncate text-restro-text">
                        #{job.id} · {job.item_name || "Label"}
                      </span>
                      <StatusBadge
                        domain="generic"
                        status={job.status || "queued"}
                        label={job.status || "queued"}
                      />
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </>
  );

  if (embedded) return body;
  return <Page className="px-4 py-3">{body}</Page>;
}
