/**
 * Stock requisitions: raise an outlet request, approve it line by line, route
 * it to the central kitchen or a vendor, and fulfil it.
 */

import React, { useEffect, useState } from "react";
import { toast } from "react-hot-toast";
import { IconEye, IconPlus, IconRefresh, IconTrash } from "@tabler/icons-react";
import Page from "../../../components/Page";
import DataTable from "../../../components/ui/DataTable";
import { iconStroke } from "../../../config/config";
import {
  errorMessage,
  requisitionsApi,
  useInventoryItemsProcurement,
  useLocations,
  useOutlets,
  useStockRequisition,
  useStockRequisitions,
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

const STATUSES = [
  "all",
  "draft",
  "pending",
  "approved",
  "rejected",
  "in_production",
  "ordered",
  "fulfilled",
  "cancelled",
];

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

const routeLabel = (route) =>
  route === "central_kitchen" ? "Central kitchen" : route === "vendor" ? "Vendor" : route || "-";

export default function RequisitionsPage() {
  const [status, setStatus] = useState("all");
  const [outletFilter, setOutletFilter] = useState("");
  const [form, setForm] = useState({ outlet_id: "", location_id: "", notes: "" });
  const [lines, setLines] = useState([{ inventory_item_id: "", quantity: "" }]);
  const [saving, setSaving] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [approvals, setApprovals] = useState({});
  const [centralLocationId, setCentralLocationId] = useState("");
  const [fulfilBatchId, setFulfilBatchId] = useState("");
  const [fulfilPoId, setFulfilPoId] = useState("");
  const [busy, setBusy] = useState(false);

  const { data: outlets } = useOutlets();
  const { data: locations } = useLocations();
  const { data: items } = useInventoryItemsProcurement({ perPage: 200 });
  const {
    data: requisitions,
    error,
    isLoading,
    mutate: reloadList,
  } = useStockRequisitions({
    status: status === "all" ? undefined : status,
    outlet_id: outletFilter || undefined,
  });
  const {
    data: detail,
    error: detailError,
    isLoading: detailLoading,
    mutate: reloadDetail,
  } = useStockRequisition(selectedId);

  useEffect(() => {
    if (!detail) return;
    const next = {};
    (detail.items || []).forEach((item) => {
      next[item.inventory_item_id] =
        item.approved_quantity === null || item.approved_quantity === undefined
          ? item.quantity
          : item.approved_quantity;
    });
    setApprovals(next);
    setCentralLocationId(detail.routed_to_location_id || "");
    setFulfilBatchId("");
    setFulfilPoId("");
  }, [detail]);

  const updateLine = (index, key, value) =>
    setLines((current) =>
      current.map((line, lineIndex) => (lineIndex === index ? { ...line, [key]: value } : line))
    );

  const addLine = () => setLines((current) => [...current, { inventory_item_id: "", quantity: "" }]);
  const removeLine = (index) =>
    setLines((current) => (current.length === 1 ? current : current.filter((_, i) => i !== index)));

  const onCreate = async (event) => {
    event.preventDefault();
    const payloadLines = lines
      .filter((line) => line.inventory_item_id && Number(line.quantity) > 0)
      .map((line) => ({
        inventory_item_id: Number(line.inventory_item_id),
        quantity: Number(line.quantity),
      }));
    if (!payloadLines.length) {
      toast.error("Add at least one item and quantity.");
      return;
    }
    const itemIds = payloadLines.map((line) => line.inventory_item_id);
    if (new Set(itemIds).size !== itemIds.length) {
      toast.error("Each item can only appear once.");
      return;
    }
    setSaving(true);
    try {
      const created = await requisitionsApi.stock.create({
        outlet_id: form.outlet_id ? Number(form.outlet_id) : undefined,
        location_id: form.location_id ? Number(form.location_id) : undefined,
        notes: form.notes || undefined,
        items: payloadLines,
      });
      toast.success("Stock requisition created.");
      const id = created?.data?.data?.id || created?.data?.id;
      setForm({ outlet_id: "", location_id: "", notes: "" });
      setLines([{ inventory_item_id: "", quantity: "" }]);
      reloadList();
      if (id) setSelectedId(id);
    } catch (err) {
      toast.error(errorMessage(err, "Could not create the requisition."));
    } finally {
      setSaving(false);
    }
  };

  const transition = async (nextStatus, extra = {}) => {
    setBusy(true);
    try {
      await requisitionsApi.stock.transition(selectedId, { status: nextStatus, ...extra });
      toast.success(`Requisition moved to ${label(nextStatus)}.`);
      reloadDetail();
      reloadList();
    } catch (err) {
      toast.error(errorMessage(err, "Could not update the requisition."));
    } finally {
      setBusy(false);
    }
  };

  const onApprove = () =>
    transition("approved", {
      approvals,
      central_location_id: centralLocationId ? Number(centralLocationId) : undefined,
    });

  const onFulfil = async () => {
    setBusy(true);
    try {
      await requisitionsApi.stock.fulfil(selectedId, {
        central_kitchen_batch_id: fulfilBatchId ? Number(fulfilBatchId) : undefined,
        purchase_order_id: fulfilPoId ? Number(fulfilPoId) : undefined,
      });
      toast.success("Requisition fulfilled.");
      reloadDetail();
      reloadList();
    } catch (err) {
      toast.error(errorMessage(err, "Could not fulfil the requisition."));
    } finally {
      setBusy(false);
    }
  };

  const columns = [
    {
      key: "requisition_number",
      header: "Requisition",
      render: (row) => (
        <span className="font-mono text-xs">{row.requisition_number || `#${row.id}`}</span>
      ),
    },
    { key: "outlet_name", header: "Outlet", render: (row) => row.outlet_name || "-" },
    { key: "status", header: "Status", render: (row) => <StatusPill status={row.status} label={label(row.status)} /> },
    {
      key: "route",
      header: "Route",
      render: (row) =>
        row.route ? (
          <span className="badge badge-outline badge-sm">{routeLabel(row.route)}</span>
        ) : (
          "-"
        ),
    },
    { key: "item_count", header: "Items", type: "number", render: (row) => row.item_count ?? 0 },
    { key: "created_at", header: "Created", render: (row) => shortDate(row.created_at) },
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

  const canSubmit = detail?.status === "draft";
  const canApprove = detail?.status === "pending";
  const canReject = ["pending"].includes(detail?.status);
  const canCancel = ["draft", "pending", "approved", "in_production", "ordered"].includes(detail?.status);
  const canFulfil = ["approved", "in_production", "ordered"].includes(detail?.status);

  return (
    <Page>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-2xl text-restro-text">Stock requisitions</h3>
          <p className="text-sm text-gray-500">
            Raise an outlet request, approve it line by line and route it to the central kitchen or a vendor.
          </p>
        </div>
        <GhostButton type="button" onClick={() => reloadList()}>
          <IconRefresh size={16} stroke={iconStroke} /> Refresh
        </GhostButton>
      </div>

      <Card title="New requisition" subtitle="Ask the central store for the stock this outlet needs.">
        <form onSubmit={onCreate} className="space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            <Field label="Outlet">
              <select
                className={inputClass}
                value={form.outlet_id}
                onChange={(event) => setForm((current) => ({ ...current, outlet_id: event.target.value }))}
              >
                <option value="">Select outlet</option>
                {(outlets || []).map((outlet) => (
                  <option key={outlet.id} value={outlet.id}>
                    {outlet.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Delivery location">
              <select
                className={inputClass}
                value={form.location_id}
                onChange={(event) => setForm((current) => ({ ...current, location_id: event.target.value }))}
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
              <div key={index} className="grid gap-2 sm:grid-cols-[1fr_140px_44px]">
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
              {saving ? "Creating..." : "Create requisition"}
            </PrimaryButton>
          </div>
        </form>
      </Card>

      <Card
        title="Requisitions"
        actions={
          <div className="flex flex-wrap gap-2">
            <select
              className={inputClass}
              value={status}
              onChange={(event) => setStatus(event.target.value)}
            >
              {STATUSES.map((entry) => (
                <option key={entry} value={entry}>
                  {entry === "all" ? "All statuses" : label(entry)}
                </option>
              ))}
            </select>
            <select
              className={inputClass}
              value={outletFilter}
              onChange={(event) => setOutletFilter(event.target.value)}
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
          columns={columns}
          rows={requisitions}
          rowKey="id"
          loading={isLoading}
          error={error}
          onRetry={() => reloadList()}
          emptyTitle="No requisitions yet"
          emptyDescription="Create one above to request stock for an outlet."
          searchable={false}
          pageSize={15}
        />
      </Card>

      {selectedId ? (
        <Card
          title={detail ? detail.requisition_number || `Requisition #${selectedId}` : "Requisition"}
          subtitle={detail ? `${detail.outlet_name || "No outlet"} · ${detail.location_name || "No location"}` : null}
          actions={
            <GhostButton type="button" onClick={() => setSelectedId(null)}>
              Close
            </GhostButton>
          }
        >
          {detailLoading ? <LoadingState label="Loading requisition..." /> : null}
          {detailError ? (
            <EmptyState label="Could not load the requisition." action={<GhostButton onClick={() => reloadDetail()}>Retry</GhostButton>} />
          ) : null}
          {!detailLoading && !detailError && detail ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <StatusPill status={detail.status} label={label(detail.status)} />
                <span className="text-gray-500">Route: {routeLabel(detail.route)}</span>
                <span className="text-gray-500">Created: {shortDate(detail.created_at)}</span>
                {detail.notes ? <span className="text-gray-500">Notes: {detail.notes}</span> : null}
              </div>

              {(detail.items || []).length === 0 ? (
                <EmptyState label="No lines on this requisition." />
              ) : (
                <div className="overflow-x-auto">
                  <table className="table table-sm w-full">
                    <thead>
                      <tr>
                        <th>Item</th>
                        <th>Requested</th>
                        <th>Approved</th>
                        {canApprove ? <th>Approve quantity</th> : null}
                      </tr>
                    </thead>
                    <tbody>
                      {(detail.items || []).map((item) => (
                        <tr key={item.id}>
                          <td>{item.item_title}</td>
                          <td>
                            {number(item.quantity)} {item.item_unit || ""}
                          </td>
                          <td>
                            {item.approved_quantity === null || item.approved_quantity === undefined
                              ? "-"
                              : number(item.approved_quantity)}
                          </td>
                          {canApprove ? (
                            <td>
                              <input
                                className={inputClass}
                                type="number"
                                min="0"
                                max={item.quantity}
                                step="0.0001"
                                value={approvals[item.inventory_item_id] ?? ""}
                                onChange={(event) =>
                                  setApprovals((current) => ({
                                    ...current,
                                    [item.inventory_item_id]: event.target.value,
                                  }))
                                }
                              />
                            </td>
                          ) : null}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {canApprove ? (
                <div className="flex flex-wrap items-end gap-3">
                  <Field label="Central kitchen location">
                    <select
                      className={inputClass}
                      value={centralLocationId}
                      onChange={(event) => setCentralLocationId(event.target.value)}
                    >
                      <option value="">No central location</option>
                      {(locations || []).map((location) => (
                        <option key={location.id} value={location.id}>
                          {location.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <PrimaryButton type="button" disabled={busy} onClick={onApprove}>
                    Approve
                  </PrimaryButton>
                </div>
              ) : null}

              {canFulfil ? (
                <div className="flex flex-wrap items-end gap-3">
                  <Field label="Central kitchen batch id">
                    <input
                      className={inputClass}
                      type="number"
                      min="1"
                      value={fulfilBatchId}
                      onChange={(event) => setFulfilBatchId(event.target.value)}
                    />
                  </Field>
                  <Field label="Purchase order id">
                    <input
                      className={inputClass}
                      type="number"
                      min="1"
                      value={fulfilPoId}
                      onChange={(event) => setFulfilPoId(event.target.value)}
                    />
                  </Field>
                  <GhostButton type="button" disabled={busy} onClick={onFulfil}>
                    Fulfil
                  </GhostButton>
                </div>
              ) : null}

              <div className="flex flex-wrap gap-2">
                {canSubmit ? (
                  <PrimaryButton type="button" disabled={busy} onClick={() => transition("pending")}>
                    Submit for approval
                  </PrimaryButton>
                ) : null}
                {canReject ? (
                  <GhostButton type="button" disabled={busy} onClick={() => transition("rejected")}>
                    Reject
                  </GhostButton>
                ) : null}
                {canCancel ? (
                  <GhostButton type="button" disabled={busy} onClick={() => transition("cancelled")}>
                    Cancel
                  </GhostButton>
                ) : null}
              </div>
            </div>
          ) : null}
        </Card>
      ) : null}
    </Page>
  );
}
