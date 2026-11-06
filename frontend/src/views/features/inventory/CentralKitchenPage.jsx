/**
 * Central kitchen: produce batches, dispatch them to outlets and receive the
 * dispatch at the branch by scanning barcodes.
 */

import React, { useEffect, useMemo, useState } from "react";
import { toast } from "react-hot-toast";
import {
  IconEye,
  IconPlus,
  IconRefresh,
  IconScan,
  IconTrash,
} from "@tabler/icons-react";
import Page from "../../../components/Page";
import DataTable from "../../../components/ui/DataTable";
import { iconStroke } from "../../../config/config";
import {
  centralKitchenApi,
  errorMessage,
  useCentralBatch,
  useCentralBatches,
  useCentralDispatch,
  useCentralDispatches,
  useInventoryItemsProcurement,
  useLocations,
  useOutlets,
} from "./api";
import {
  Card,
  EmptyState,
  Field,
  GhostButton,
  LoadingState,
  PrimaryButton,
  StatusPill,
  inputClass,
} from "./ui";

const BATCH_STATUSES = ["all", "draft", "in_production", "ready", "dispatched", "completed", "cancelled"];
const DISPATCH_STATUSES = ["all", "pending", "dispatched", "received", "cancelled"];

const label = (value) =>
  String(value || "-")
    .replace(/_/g, " ")
    .replace(/^./, (char) => char.toUpperCase());

const number = (value, suffix = "") => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return "-";
  return `${parsed.toLocaleString(undefined, { maximumFractionDigits: 4 })}${suffix}`;
};

const shortDate = (value) => (value ? String(value).replace("T", " ").slice(0, 16) : "-");

const emptyBatchLine = { inventory_item_id: "", quantity: "", barcode: "" };
const emptyScan = { barcode: "", inventory_item_id: "", quantity: "" };

export default function CentralKitchenPage() {
  const [batchStatus, setBatchStatus] = useState("all");
  const [selectedBatchId, setSelectedBatchId] = useState(null);
  const [form, setForm] = useState({ source_location_id: "", notes: "" });
  const [lines, setLines] = useState([{ ...emptyBatchLine }]);
  const [saving, setSaving] = useState(false);
  const [dispatchForm, setDispatchForm] = useState({
    outlet_id: "",
    destination_location_id: "",
    quantities: {},
  });
  const [batchBusy, setBatchBusy] = useState(false);

  const [dispatchStatus, setDispatchStatus] = useState("all");
  const [dispatchOutletFilter, setDispatchOutletFilter] = useState("");
  const [selectedDispatchId, setSelectedDispatchId] = useState(null);
  const [scans, setScans] = useState([{ ...emptyScan }]);
  const [receiveMeta, setReceiveMeta] = useState({ destination_location_id: "", unit_cost: "" });
  const [receiving, setReceiving] = useState(false);

  const { data: locations } = useLocations();
  const { data: outlets } = useOutlets();
  const { data: items } = useInventoryItemsProcurement({ perPage: 200 });

  const {
    data: batches,
    error: batchesError,
    isLoading: batchesLoading,
    mutate: reloadBatches,
  } = useCentralBatches({ status: batchStatus === "all" ? undefined : batchStatus });
  const {
    data: batch,
    error: batchError,
    isLoading: batchLoading,
    mutate: reloadBatch,
  } = useCentralBatch(selectedBatchId);
  const {
    data: dispatches,
    error: dispatchesError,
    isLoading: dispatchesLoading,
    mutate: reloadDispatches,
  } = useCentralDispatches({
    status: dispatchStatus === "all" ? undefined : dispatchStatus,
    outlet_id: dispatchOutletFilter || undefined,
  });
  const {
    data: dispatch,
    error: dispatchError,
    isLoading: dispatchLoading,
    mutate: reloadDispatch,
  } = useCentralDispatch(selectedDispatchId);

  useEffect(() => {
    setDispatchForm((current) => ({ ...current, quantities: {} }));
  }, [batch?.id]);

  useEffect(() => {
    if (!dispatch) return;
    setReceiveMeta({
      destination_location_id: dispatch.destination_location_id || "",
      unit_cost: "",
    });
    setScans([{ ...emptyScan }]);
  }, [dispatch]);

  const updateLine = (index, key, value) =>
    setLines((current) =>
      current.map((line, lineIndex) => (lineIndex === index ? { ...line, [key]: value } : line))
    );
  const addLine = () => setLines((current) => [...current, { ...emptyBatchLine }]);
  const removeLine = (index) =>
    setLines((current) => (current.length === 1 ? current : current.filter((_, i) => i !== index)));

  const updateScan = (index, key, value) =>
    setScans((current) =>
      current.map((scan, scanIndex) => (scanIndex === index ? { ...scan, [key]: value } : scan))
    );
  const addScan = () => setScans((current) => [...current, { ...emptyScan }]);
  const removeScan = (index) =>
    setScans((current) => (current.length === 1 ? current : current.filter((_, i) => i !== index)));

  const batchItemOptions = useMemo(() => batch?.items || [], [batch]);

  const onCreateBatch = async (event) => {
    event.preventDefault();
    const payloadLines = lines
      .filter((line) => line.inventory_item_id && Number(line.quantity) > 0)
      .map((line) => ({
        inventory_item_id: Number(line.inventory_item_id),
        quantity: Number(line.quantity),
        barcode: line.barcode || undefined,
      }));
    if (!payloadLines.length) {
      toast.error("Add at least one item and quantity.");
      return;
    }
    setSaving(true);
    try {
      const created = await centralKitchenApi.createBatch({
        source_location_id: form.source_location_id ? Number(form.source_location_id) : undefined,
        notes: form.notes || undefined,
        items: payloadLines,
      });
      toast.success("Central kitchen batch created.");
      const id = created?.data?.data?.id || created?.data?.id;
      setForm({ source_location_id: "", notes: "" });
      setLines([{ ...emptyBatchLine }]);
      reloadBatches();
      if (id) setSelectedBatchId(id);
    } catch (err) {
      toast.error(errorMessage(err, "Could not create the batch."));
    } finally {
      setSaving(false);
    }
  };

  const transitionBatch = async (nextStatus) => {
    setBatchBusy(true);
    try {
      await centralKitchenApi.transitionBatch(selectedBatchId, { status: nextStatus });
      toast.success(`Batch moved to ${label(nextStatus)}.`);
      reloadBatch();
      reloadBatches();
    } catch (err) {
      toast.error(errorMessage(err, "Could not update the batch."));
    } finally {
      setBatchBusy(false);
    }
  };

  const onDispatch = async () => {
    if (!dispatchForm.outlet_id) {
      toast.error("Pick the destination outlet.");
      return;
    }
    const dispatchLines = Object.entries(dispatchForm.quantities)
      .filter(([, value]) => Number(value) > 0)
      .map(([itemId, value]) => ({
        inventory_item_id: Number(itemId),
        quantity: Number(value),
      }));
    if (!dispatchLines.length) {
      toast.error("Enter a dispatch quantity for at least one item.");
      return;
    }
    setBatchBusy(true);
    try {
      await centralKitchenApi.dispatchBatch(selectedBatchId, {
        destinations: [
          {
            outlet_id: Number(dispatchForm.outlet_id),
            destination_location_id: dispatchForm.destination_location_id
              ? Number(dispatchForm.destination_location_id)
              : undefined,
            items: dispatchLines,
          },
        ],
      });
      toast.success("Batch dispatched.");
      setDispatchForm({ outlet_id: "", destination_location_id: "", quantities: {} });
      reloadBatch();
      reloadBatches();
      reloadDispatches();
    } catch (err) {
      toast.error(errorMessage(err, "Could not dispatch the batch."));
    } finally {
      setBatchBusy(false);
    }
  };

  const onReceive = async (event) => {
    event.preventDefault();
    const payloadScans = scans
      .filter((scan) => Number(scan.quantity) > 0 && (scan.barcode || scan.inventory_item_id))
      .map((scan) => ({
        barcode: scan.barcode || undefined,
        inventory_item_id: scan.inventory_item_id ? Number(scan.inventory_item_id) : undefined,
        quantity: Number(scan.quantity),
      }));
    if (!payloadScans.length) {
      toast.error("Add at least one scan with a quantity.");
      return;
    }
    setReceiving(true);
    try {
      await centralKitchenApi.receiveDispatch(selectedDispatchId, {
        destination_location_id: receiveMeta.destination_location_id
          ? Number(receiveMeta.destination_location_id)
          : undefined,
        unit_cost: receiveMeta.unit_cost ? Number(receiveMeta.unit_cost) : undefined,
        scans: payloadScans,
      });
      toast.success("Dispatch received.");
      reloadDispatch();
      reloadDispatches();
    } catch (err) {
      toast.error(errorMessage(err, "Could not receive the dispatch."));
    } finally {
      setReceiving(false);
    }
  };

  const batchColumns = [
    {
      key: "batch_number",
      header: "Batch",
      render: (row) => <span className="font-mono text-xs">{row.batch_number || `#${row.id}`}</span>,
    },
    { key: "source_location_name", header: "Source location", render: (row) => row.source_location_name || "-" },
    { key: "status", header: "Status", render: (row) => <StatusPill status={row.status} label={label(row.status)} /> },
    { key: "item_count", header: "Items", type: "number", render: (row) => row.item_count ?? 0 },
    { key: "created_at", header: "Created", render: (row) => shortDate(row.created_at) },
    {
      key: "actions",
      header: "Actions",
      sortable: false,
      render: (row) => (
        <GhostButton type="button" onClick={() => setSelectedBatchId(row.id)}>
          <IconEye size={16} stroke={iconStroke} /> Open
        </GhostButton>
      ),
    },
  ];

  const dispatchColumns = [
    {
      key: "transfer_number",
      header: "Dispatch",
      render: (row) => <span className="font-mono text-xs">{row.transfer_number || `#${row.id}`}</span>,
    },
    { key: "batch_number", header: "Batch", render: (row) => row.batch_number || "-" },
    { key: "outlet_name", header: "Outlet", render: (row) => row.outlet_name || "-" },
    { key: "status", header: "Status", render: (row) => <StatusPill status={row.status} label={label(row.status)} /> },
    { key: "item_count", header: "Items", type: "number", render: (row) => row.item_count ?? 0 },
    { key: "created_at", header: "Created", render: (row) => shortDate(row.created_at) },
    {
      key: "actions",
      header: "Actions",
      sortable: false,
      render: (row) => (
        <GhostButton type="button" onClick={() => setSelectedDispatchId(row.id)}>
          <IconEye size={16} stroke={iconStroke} /> Open
        </GhostButton>
      ),
    },
  ];

  const canDispatch = ["draft", "in_production", "ready"].includes(batch?.status);
  const canStart = batch?.status === "draft";
  const canReady = ["draft", "in_production"].includes(batch?.status);
  const canComplete = batch?.status === "dispatched";
  const canCancel = ["draft", "in_production", "ready", "dispatched"].includes(batch?.status);
  const canReceive = dispatch?.status === "dispatched";

  return (
    <Page>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-2xl text-restro-text">Central kitchen</h3>
          <p className="text-sm text-gray-500">
            Produce a batch, dispatch it to an outlet and receive it at the branch by scanning barcodes.
          </p>
        </div>
        <GhostButton
          type="button"
          onClick={() => {
            reloadBatches();
            reloadDispatches();
          }}
        >
          <IconRefresh size={16} stroke={iconStroke} /> Refresh
        </GhostButton>
      </div>

      <Card title="New batch" subtitle="Create a production batch from the central kitchen source location.">
        <form onSubmit={onCreateBatch} className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Source location">
              <select
                className={inputClass}
                value={form.source_location_id}
                onChange={(event) => setForm((current) => ({ ...current, source_location_id: event.target.value }))}
              >
                <option value="">Select location</option>
                {(locations || []).map((location) => (
                  <option key={location.id} value={location.id}>
                    {location.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Notes">
              <input
                className={inputClass}
                placeholder="Optional note"
                value={form.notes}
                onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))}
              />
            </Field>
          </div>

          <div className="space-y-2">
            {lines.map((line, index) => (
              <div key={index} className="grid gap-2 sm:grid-cols-[1fr_120px_1fr_44px]">
                <select
                  className={inputClass}
                  value={line.inventory_item_id}
                  onChange={(event) => updateLine(index, "inventory_item_id", event.target.value)}
                >
                  <option value="">Select item</option>
                  {(items || []).map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.title}
                    </option>
                  ))}
                </select>
                <input
                  className={inputClass}
                  type="number"
                  min="0"
                  step="0.0001"
                  placeholder="Quantity"
                  value={line.quantity}
                  onChange={(event) => updateLine(index, "quantity", event.target.value)}
                />
                <input
                  className={inputClass}
                  placeholder="Barcode (optional)"
                  value={line.barcode}
                  onChange={(event) => updateLine(index, "barcode", event.target.value)}
                />
                <GhostButton type="button" onClick={() => removeLine(index)} aria-label="Remove line">
                  <IconTrash size={16} stroke={iconStroke} />
                </GhostButton>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap gap-2">
            <GhostButton type="button" onClick={addLine}>
              <IconPlus size={16} stroke={iconStroke} /> Add item
            </GhostButton>
            <PrimaryButton type="submit" disabled={saving}>
              {saving ? "Creating..." : "Create batch"}
            </PrimaryButton>
          </div>
        </form>
      </Card>

      <Card
        title="Batches"
        actions={
          <select className={inputClass} value={batchStatus} onChange={(event) => setBatchStatus(event.target.value)}>
            {BATCH_STATUSES.map((entry) => (
              <option key={entry} value={entry}>
                {entry === "all" ? "All statuses" : label(entry)}
              </option>
            ))}
          </select>
        }
      >
        <DataTable
          columns={batchColumns}
          rows={batches}
          rowKey="id"
          loading={batchesLoading}
          error={batchesError}
          onRetry={() => reloadBatches()}
          emptyTitle="No central kitchen batches yet"
          emptyDescription="Create a batch above to start production."
          searchable={false}
          pageSize={15}
        />
      </Card>

      {selectedBatchId ? (
        <Card
          title={batch ? batch.batch_number || `Batch #${selectedBatchId}` : "Batch"}
          subtitle={batch ? batch.source_location_name || null : null}
          actions={
            <GhostButton type="button" onClick={() => setSelectedBatchId(null)}>
              Close
            </GhostButton>
          }
        >
          {batchLoading ? <LoadingState label="Loading batch..." /> : null}
          {batchError ? <EmptyState label="Could not load the batch." /> : null}
          {!batchLoading && !batchError && batch ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <StatusPill status={batch.status} label={label(batch.status)} />
                <span className="text-gray-500">Created: {shortDate(batch.created_at)}</span>
                <span className="text-gray-500">Produced: {shortDate(batch.produced_at)}</span>
                {batch.notes ? <span className="text-gray-500">Notes: {batch.notes}</span> : null}
              </div>

              <div className="overflow-x-auto">
                <table className="table table-sm w-full">
                  <thead>
                    <tr>
                      <th>Item</th>
                      <th>Quantity</th>
                      <th>Barcode</th>
                      <th>Unit cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(batch.items || []).map((item) => (
                      <tr key={item.id}>
                        <td>{item.item_title}</td>
                        <td>
                          {number(item.quantity)} {item.item_unit || ""}
                        </td>
                        <td>{item.barcode || "-"}</td>
                        <td>{number(item.unit_cost)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {(batch.transfers || []).length > 0 ? (
                <div>
                  <p className="mb-2 text-sm font-medium text-restro-text">Dispatches</p>
                  <div className="overflow-x-auto">
                    <table className="table table-sm w-full">
                      <thead>
                        <tr>
                          <th>Dispatch</th>
                          <th>Outlet</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(batch.transfers || []).map((transfer) => (
                          <tr key={transfer.id}>
                            <td className="font-mono text-xs">{transfer.transfer_number || `#${transfer.id}`}</td>
                            <td>{transfer.outlet_name || "-"}</td>
                            <td>{label(transfer.status)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : null}

              {canDispatch ? (
                <div className="rounded-xl border border-restro-border-green p-3">
                  <p className="mb-2 text-sm font-medium text-restro-text">Dispatch to an outlet</p>
                  <div className="mb-3 grid gap-3 md:grid-cols-2">
                    <Field label="Outlet">
                      <select
                        className={inputClass}
                        value={dispatchForm.outlet_id}
                        onChange={(event) =>
                          setDispatchForm((current) => ({ ...current, outlet_id: event.target.value }))
                        }
                      >
                        <option value="">Select outlet</option>
                        {(outlets || []).map((outlet) => (
                          <option key={outlet.id} value={outlet.id}>
                            {outlet.name}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Destination location">
                      <select
                        className={inputClass}
                        value={dispatchForm.destination_location_id}
                        onChange={(event) =>
                          setDispatchForm((current) => ({
                            ...current,
                            destination_location_id: event.target.value,
                          }))
                        }
                      >
                        <option value="">Use the outlet default</option>
                        {(locations || []).map((location) => (
                          <option key={location.id} value={location.id}>
                            {location.name}
                          </option>
                        ))}
                      </select>
                    </Field>
                  </div>
                  <div className="space-y-2">
                    {batchItemOptions.map((item) => (
                      <div key={item.id} className="grid gap-2 sm:grid-cols-[1fr_140px]">
                        <span className="text-sm text-restro-text">
                          {item.item_title}{" "}
                          <span className="text-xs text-gray-500">
                            (batch {number(item.quantity)} {item.item_unit || ""})
                          </span>
                        </span>
                        <input
                          className={inputClass}
                          type="number"
                          min="0"
                          max={item.quantity}
                          step="0.0001"
                          placeholder="Dispatch quantity"
                          value={dispatchForm.quantities[item.inventory_item_id] ?? ""}
                          onChange={(event) =>
                            setDispatchForm((current) => ({
                              ...current,
                              quantities: {
                                ...current.quantities,
                                [item.inventory_item_id]: event.target.value,
                              },
                            }))
                          }
                        />
                      </div>
                    ))}
                  </div>
                  <div className="mt-3">
                    <PrimaryButton type="button" disabled={batchBusy} onClick={onDispatch}>
                      Dispatch batch
                    </PrimaryButton>
                  </div>
                </div>
              ) : null}

              <div className="flex flex-wrap gap-2">
                {canStart ? (
                  <PrimaryButton type="button" disabled={batchBusy} onClick={() => transitionBatch("in_production")}>
                    Start production
                  </PrimaryButton>
                ) : null}
                {canReady ? (
                  <GhostButton type="button" disabled={batchBusy} onClick={() => transitionBatch("ready")}>
                    Mark ready
                  </GhostButton>
                ) : null}
                {canComplete ? (
                  <PrimaryButton type="button" disabled={batchBusy} onClick={() => transitionBatch("completed")}>
                    Complete
                  </PrimaryButton>
                ) : null}
                {canCancel ? (
                  <GhostButton type="button" disabled={batchBusy} onClick={() => transitionBatch("cancelled")}>
                    Cancel
                  </GhostButton>
                ) : null}
              </div>
            </div>
          ) : null}
        </Card>
      ) : null}

      <Card
        title="Dispatches"
        actions={
          <div className="flex flex-wrap gap-2">
            <select
              className={inputClass}
              value={dispatchStatus}
              onChange={(event) => setDispatchStatus(event.target.value)}
            >
              {DISPATCH_STATUSES.map((entry) => (
                <option key={entry} value={entry}>
                  {entry === "all" ? "All statuses" : label(entry)}
                </option>
              ))}
            </select>
            <select
              className={inputClass}
              value={dispatchOutletFilter}
              onChange={(event) => setDispatchOutletFilter(event.target.value)}
            >
              <option value="">All outlets</option>
              {(outlets || []).map((outlet) => (
                <option key={outlet.id} value={outlet.id}>
                  {outlet.name}
                </option>
              ))}
            </select>
          </div>
        }
      >
        <DataTable
          columns={dispatchColumns}
          rows={dispatches}
          rowKey="id"
          loading={dispatchesLoading}
          error={dispatchesError}
          onRetry={() => reloadDispatches()}
          emptyTitle="No dispatches yet"
          emptyDescription="Dispatch a ready batch to create one."
          searchable={false}
          pageSize={15}
        />
      </Card>

      {selectedDispatchId ? (
        <Card
          title={dispatch ? dispatch.transfer_number || `Dispatch #${selectedDispatchId}` : "Dispatch"}
          subtitle={dispatch ? `${dispatch.batch_number || ""} · ${dispatch.outlet_name || ""}` : null}
          actions={
            <GhostButton type="button" onClick={() => setSelectedDispatchId(null)}>
              Close
            </GhostButton>
          }
        >
          {dispatchLoading ? <LoadingState label="Loading dispatch..." /> : null}
          {dispatchError ? <EmptyState label="Could not load the dispatch." /> : null}
          {!dispatchLoading && !dispatchError && dispatch ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <StatusPill status={dispatch.status} label={label(dispatch.status)} />
                <span className="text-gray-500">Created: {shortDate(dispatch.created_at)}</span>
              </div>

              <div className="overflow-x-auto">
                <table className="table table-sm w-full">
                  <thead>
                    <tr>
                      <th>Item</th>
                      <th>Dispatched</th>
                      <th>Received</th>
                      <th>Barcode</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(dispatch.items || []).map((item) => (
                      <tr key={item.id}>
                        <td>{item.item_title}</td>
                        <td>
                          {number(item.quantity)} {item.item_unit || ""}
                        </td>
                        <td>{number(item.received_quantity)}</td>
                        <td>{item.barcode || "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {canReceive ? (
                <form onSubmit={onReceive} className="rounded-xl border border-restro-border-green p-3">
                  <p className="mb-2 text-sm font-medium text-restro-text">Receive by barcode scans</p>
                  <div className="mb-3 grid gap-3 md:grid-cols-2">
                    <Field label="Destination location">
                      <select
                        className={inputClass}
                        value={receiveMeta.destination_location_id}
                        onChange={(event) =>
                          setReceiveMeta((current) => ({
                            ...current,
                            destination_location_id: event.target.value,
                          }))
                        }
                      >
                        <option value="">Use the dispatch destination</option>
                        {(locations || []).map((location) => (
                          <option key={location.id} value={location.id}>
                            {location.name}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Unit cost">
                      <input
                        className={inputClass}
                        type="number"
                        min="0"
                        step="0.01"
                        value={receiveMeta.unit_cost}
                        onChange={(event) =>
                          setReceiveMeta((current) => ({ ...current, unit_cost: event.target.value }))
                        }
                      />
                    </Field>
                  </div>
                  <div className="space-y-2">
                    {scans.map((scan, index) => (
                      <div key={index} className="grid gap-2 sm:grid-cols-[1fr_1fr_120px_44px]">
                        <input
                          className={inputClass}
                          placeholder="Scan barcode"
                          value={scan.barcode}
                          onChange={(event) => updateScan(index, "barcode", event.target.value)}
                        />
                        <select
                          className={inputClass}
                          value={scan.inventory_item_id}
                          onChange={(event) => updateScan(index, "inventory_item_id", event.target.value)}
                        >
                          <option value="">Or pick the item</option>
                          {(dispatch.items || []).map((item) => (
                            <option key={item.id} value={item.inventory_item_id}>
                              {item.item_title}
                            </option>
                          ))}
                        </select>
                        <input
                          className={inputClass}
                          type="number"
                          min="0"
                          step="0.0001"
                          placeholder="Quantity"
                          value={scan.quantity}
                          onChange={(event) => updateScan(index, "quantity", event.target.value)}
                        />
                        <GhostButton type="button" onClick={() => removeScan(index)} aria-label="Remove scan">
                          <IconTrash size={16} stroke={iconStroke} />
                        </GhostButton>
                      </div>
                    ))}
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <GhostButton type="button" onClick={addScan}>
                      <IconPlus size={16} stroke={iconStroke} /> Add scan
                    </GhostButton>
                    <PrimaryButton type="submit" disabled={receiving}>
                      <IconScan size={16} stroke={iconStroke} />
                      {receiving ? " Receiving..." : " Receive dispatch"}
                    </PrimaryButton>
                  </div>
                </form>
              ) : null}
            </div>
          ) : null}
        </Card>
      ) : null}
    </Page>
  );
}
