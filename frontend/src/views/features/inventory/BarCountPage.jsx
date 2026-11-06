/**
 * Blind bar count: build a count sheet from a location, submit the counted
 * quantities, approve the variance and run the night audit.
 */

import React, { useEffect, useMemo, useState } from "react";
import { toast } from "react-hot-toast";
import { IconEye, IconMoon, IconRefresh } from "@tabler/icons-react";
import Page from "../../../components/Page";
import DataTable from "../../../components/ui/DataTable";
import { iconStroke } from "../../../config/config";
import {
  barApi,
  errorMessage,
  useBarCount,
  useBarCounts,
  useInventoryItemsProcurement,
  useLocations,
} from "./api";
import {
  Card,
  EmptyState,
  ErrorState,
  Field,
  GhostButton,
  LoadingState,
  PrimaryButton,
  StatTile,
  StatusPill,
  inputClass,
} from "./ui";

const STATUSES = ["all", "draft", "counted", "pending_approval", "approved", "posted", "cancelled"];

const label = (value) =>
  String(value || "-")
    .replace(/_/g, " ")
    .replace(/^./, (char) => char.toUpperCase());

const number = (value, suffix = "") => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return "-";
  return `${parsed.toLocaleString(undefined, { maximumFractionDigits: 4 })}${suffix}`;
};

const shortDate = (value) => (value ? String(value).slice(0, 10) : "-");

export default function BarCountPage() {
  const [status, setStatus] = useState("all");
  const [locationId, setLocationId] = useState("");
  const [businessDate, setBusinessDate] = useState("");
  const [itemSearch, setItemSearch] = useState("");
  const [selectedItemIds, setSelectedItemIds] = useState([]);
  const [creating, setCreating] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [counts, setCounts] = useState({});
  const [tolerance, setTolerance] = useState("0");
  const [busy, setBusy] = useState(false);
  const [auditResult, setAuditResult] = useState(null);

  const { data: countsList, error, isLoading, mutate } = useBarCounts({
    status: status === "all" ? undefined : status,
  });
  const { data: locations } = useLocations();
  const { data: items } = useInventoryItemsProcurement({ perPage: 200 });
  const {
    data: countDetail,
    error: detailError,
    isLoading: detailLoading,
    mutate: reloadDetail,
  } = useBarCount(selectedId);

  useEffect(() => {
    if (!locationId && locations?.length) {
      const preferred = locations.find((location) => location.is_default) || locations[0];
      if (preferred) setLocationId(String(preferred.id));
    }
  }, [locations, locationId]);

  useEffect(() => {
    if (!countDetail) return;
    const initial = {};
    (countDetail.lines || []).forEach((line) => {
      initial[line.inventory_item_id] =
        line.counted_quantity === null || line.counted_quantity === undefined
          ? ""
          : line.counted_quantity;
    });
    setCounts(initial);
  }, [countDetail]);

  const filteredItems = useMemo(() => {
    const needle = itemSearch.trim().toLowerCase();
    if (!needle) return items || [];
    return (items || []).filter((item) => String(item.title || "").toLowerCase().includes(needle));
  }, [items, itemSearch]);

  const toggleItem = (id) =>
    setSelectedItemIds((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id]
    );

  const onCreate = async (event) => {
    event.preventDefault();
    if (!locationId) {
      toast.error("Pick the bar location for this count.");
      return;
    }
    if (!selectedItemIds.length) {
      toast.error("Select at least one item to count.");
      return;
    }
    setCreating(true);
    try {
      const created = await barApi.createCount({
        location_id: Number(locationId),
        business_date: businessDate || undefined,
        item_ids: selectedItemIds,
      });
      toast.success("Bar count created.");
      const id = created?.data?.data?.id || created?.data?.id;
      mutate();
      if (id) setSelectedId(id);
    } catch (err) {
      toast.error(errorMessage(err, "Could not create the count."));
    } finally {
      setCreating(false);
    }
  };

  const onSubmit = async () => {
    const lines = Object.entries(counts)
      .filter(([, value]) => value !== "" && value !== null && value !== undefined)
      .map(([itemId, value]) => ({
        inventory_item_id: Number(itemId),
        counted_quantity: Number(value),
      }));
    if (!lines.length) {
      toast.error("Enter at least one counted quantity.");
      return;
    }
    setBusy(true);
    try {
      await barApi.submitCount(selectedId, { lines });
      toast.success("Blind count submitted.");
      reloadDetail();
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, "Could not submit the count."));
    } finally {
      setBusy(false);
    }
  };

  const onApprove = async () => {
    setBusy(true);
    try {
      await barApi.approveCount(selectedId, { tolerance_percent: Number(tolerance) || 0 });
      toast.success("Count approved and variances posted.");
      reloadDetail();
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, "Could not approve the count."));
    } finally {
      setBusy(false);
    }
  };

  const onNightAudit = async () => {
    setBusy(true);
    try {
      const result = await barApi.nightAudit({
        location_id: locationId ? Number(locationId) : undefined,
        item_ids: selectedItemIds.length ? selectedItemIds : undefined,
        next_business_date: businessDate || undefined,
      });
      setAuditResult(result?.data?.data || result?.data || null);
      toast.success("Night audit finished.");
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, "Could not run the night audit."));
    } finally {
      setBusy(false);
    }
  };

  const columns = [
    {
      key: "count_number",
      header: "Count",
      render: (row) => <span className="font-mono text-xs">{row.count_number || `#${row.id}`}</span>,
    },
    { key: "location_name", header: "Location", render: (row) => row.location_name || "-" },
    { key: "business_date", header: "Business date", render: (row) => shortDate(row.business_date) },
    { key: "line_count", header: "Lines", type: "number", render: (row) => row.line_count ?? 0 },
    {
      key: "status",
      header: "Status",
      render: (row) => <StatusPill status={row.status} label={label(row.status)} />,
    },
    {
      key: "actions",
      header: "Actions",
      sortable: false,
      render: (row) => (
        <GhostButton type="button" onClick={() => setSelectedId(row.id)}>
          <IconEye size={16} stroke={iconStroke} /> Open
        </GhostButton>
      ),
    },
  ];

  const canEnter = countDetail?.status === "draft";
  const showSystem = countDetail?.status !== "draft";

  return (
    <Page>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-2xl text-restro-text">Bar count</h3>
          <p className="text-sm text-gray-500">
            Blind count the bar, reveal the system quantity after submission and approve the variance.
          </p>
        </div>
        <GhostButton type="button" onClick={() => mutate()}>
          <IconRefresh size={16} stroke={iconStroke} /> Refresh
        </GhostButton>
      </div>

      <Card title="Start a blind count" subtitle="The counter should not see the system quantity while entering counts.">
        <form onSubmit={onCreate} className="space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            <Field label="Location">
              <select
                className={inputClass}
                value={locationId}
                onChange={(event) => setLocationId(event.target.value)}
              >
                <option value="">Select location</option>
                {(locations || []).map((location) => (
                  <option key={location.id} value={location.id}>
                    {location.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Business date">
              <input
                className={inputClass}
                type="date"
                value={businessDate}
                onChange={(event) => setBusinessDate(event.target.value)}
              />
            </Field>
            <Field label="Find items">
              <input
                className={inputClass}
                placeholder="Search the item list..."
                value={itemSearch}
                onChange={(event) => setItemSearch(event.target.value)}
              />
            </Field>
          </div>

          <div className="max-h-56 overflow-y-auto rounded-xl border border-restro-border-green p-2">
            {filteredItems.length === 0 ? (
              <EmptyState label="No items found" />
            ) : (
              <div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
                {filteredItems.map((item) => (
                  <label
                    key={item.id}
                    className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-sm text-restro-text hover:bg-restro-button-hover"
                  >
                    <input
                      type="checkbox"
                      className="checkbox checkbox-sm"
                      checked={selectedItemIds.includes(item.id)}
                      onChange={() => toggleItem(item.id)}
                    />
                    {item.title}
                  </label>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-gray-500">{selectedItemIds.length} items selected</p>
            <div className="flex gap-2">
              <GhostButton type="button" onClick={() => setSelectedItemIds(filteredItems.map((item) => item.id))}>
                Select visible
              </GhostButton>
              <GhostButton type="button" onClick={() => setSelectedItemIds([])}>
                Clear
              </GhostButton>
              <PrimaryButton type="submit" disabled={creating}>
                {creating ? "Creating..." : "Create count"}
              </PrimaryButton>
            </div>
          </div>
        </form>
      </Card>

      <Card
        title="Bar counts"
        actions={
          <select className={inputClass} value={status} onChange={(event) => setStatus(event.target.value)}>
            {STATUSES.map((entry) => (
              <option key={entry} value={entry}>
                {entry === "all" ? "All statuses" : label(entry)}
              </option>
            ))}
          </select>
        }
      >
        <DataTable
          columns={columns}
          rows={countsList}
          rowKey="id"
          loading={isLoading}
          error={error}
          onRetry={() => mutate()}
          emptyTitle="No bar counts yet"
          emptyDescription="Create a blind count to start the night audit."
          searchable={false}
          pageSize={15}
        />
      </Card>

      {selectedId ? (
        <Card
          title={countDetail ? `Count ${countDetail.count_number || `#${selectedId}`}` : "Bar count"}
          subtitle={countDetail?.location_name || null}
          actions={
            <GhostButton type="button" onClick={() => setSelectedId(null)}>
              Close
            </GhostButton>
          }
        >
          {detailLoading ? <LoadingState label="Loading count..." /> : null}
          {detailError ? <ErrorState label="Could not load the count" onRetry={() => reloadDetail()} /> : null}
          {!detailLoading && !detailError && countDetail ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <StatusPill status={countDetail.status} label={label(countDetail.status)} />
                <span className="text-gray-500">Business date: {shortDate(countDetail.business_date)}</span>
                <span className="text-gray-500">Lines: {(countDetail.lines || []).length}</span>
              </div>

              {(countDetail.lines || []).length === 0 ? (
                <EmptyState label="No lines on this count" />
              ) : (
                <div className="overflow-x-auto">
                  <table className="table table-sm w-full">
                    <thead>
                      <tr>
                        <th>Item</th>
                        <th>System quantity</th>
                        <th>Counted quantity</th>
                        <th>Variance</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {countDetail.lines.map((line) => {
                        const counted =
                          counts[line.inventory_item_id] ?? line.counted_quantity ?? "";
                        const variance =
                          showSystem && counted !== ""
                            ? Math.round((Number(counted) - Number(line.system_quantity)) * 10000) / 10000
                            : null;
                        return (
                          <tr key={line.id}>
                            <td>{line.item_title}</td>
                            <td>{showSystem ? number(line.system_quantity) : "Hidden until submit"}</td>
                            <td>
                              {canEnter ? (
                                <input
                                  className={inputClass}
                                  type="number"
                                  min="0"
                                  step="0.0001"
                                  value={counted}
                                  onChange={(event) =>
                                    setCounts((current) => ({
                                      ...current,
                                      [line.inventory_item_id]: event.target.value,
                                    }))
                                  }
                                />
                              ) : (
                                number(line.counted_quantity)
                              )}
                            </td>
                            <td
                              className={
                                variance === null
                                  ? ""
                                  : variance < 0
                                    ? "text-red-500"
                                    : variance > 0
                                      ? "text-green-600"
                                      : ""
                              }
                            >
                              {variance === null ? "-" : number(variance)}
                            </td>
                            <td>{label(line.status)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="flex flex-wrap items-end gap-2">
                {countDetail.status === "draft" ? (
                  <PrimaryButton type="button" disabled={busy} onClick={onSubmit}>
                    Submit count
                  </PrimaryButton>
                ) : null}
                {["counted", "pending_approval", "approved"].includes(countDetail.status) ? (
                  <>
                    <Field label="Tolerance %">
                      <input
                        className={`${inputClass} w-28`}
                        type="number"
                        min="0"
                        max="100"
                        step="0.01"
                        value={tolerance}
                        onChange={(event) => setTolerance(event.target.value)}
                      />
                    </Field>
                    <PrimaryButton type="button" disabled={busy} onClick={onApprove}>
                      Approve and post
                    </PrimaryButton>
                  </>
                ) : null}
              </div>
            </div>
          ) : null}
        </Card>
      ) : null}

      <Card
        title="Night audit"
        subtitle="Post every approved count for this location and open the next draft count."
      >
        <div className="flex flex-wrap items-end gap-3">
          <p className="text-sm text-gray-500">
            Location: {locations?.find((location) => String(location.id) === String(locationId))?.name || "-"}
            {" · "}
            Items: {selectedItemIds.length || "none selected"}
          </p>
          <GhostButton type="button" disabled={busy} onClick={onNightAudit}>
            <IconMoon size={16} stroke={iconStroke} /> Run night audit
          </GhostButton>
        </div>
        {auditResult ? (
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <StatTile label="Counts posted" value={auditResult.summary?.counts_posted ?? 0} />
            <StatTile label="Variance lines" value={auditResult.summary?.variance_lines ?? 0} tone="warn" />
            <StatTile label="Variance value" value={number(auditResult.summary?.variance_value)} tone="bad" />
          </div>
        ) : null}
      </Card>
    </Page>
  );
}
