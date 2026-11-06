/**
 * Serial number register: search by item, status and warranty window, act on
 * a serial and inspect its full movement history.
 */

import React, { useState } from "react";
import { toast } from "react-hot-toast";
import { IconHistory, IconPlus, IconRefresh } from "@tabler/icons-react";
import Page from "../../../components/Page";
import DataTable from "../../../components/ui/DataTable";
import Drawer from "../../../components/ui/Drawer";
import { iconStroke } from "../../../config/config";
import {
  errorMessage,
  serialsApi,
  useInventoryItemsProcurement,
  useLocations,
  useSerialHistory,
  useSerials,
} from "./api";
import {
  Card,
  EmptyState,
  ErrorState,
  Field,
  GhostButton,
  LoadingState,
  PrimaryButton,
  StatusPill,
  inputClass,
} from "./ui";

const STATUSES = [
  "all",
  "available",
  "reserved",
  "sold",
  "returned",
  "defective",
  "scrapped",
  "lost",
];

const label = (value) =>
  String(value || "-")
    .replace(/_/g, " ")
    .replace(/^./, (char) => char.toUpperCase());

const shortDate = (value) => (value ? String(value).slice(0, 10) : "-");

export default function SerialNumbersPage() {
  const [filters, setFilters] = useState({
    inventory_item_id: "",
    status: "all",
    serial: "",
    warranty_expiring_in_days: "",
  });
  const [record, setRecord] = useState({
    inventory_item_id: "",
    quantity: "",
    location_id: "",
    warranty_until: "",
  });
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(null);
  const [historyRow, setHistoryRow] = useState(null);

  const { data: serials, error, isLoading, mutate } = useSerials({
    inventory_item_id: filters.inventory_item_id || undefined,
    status: filters.status !== "all" ? filters.status : undefined,
    serial: filters.serial || undefined,
    warranty_expiring_in_days: filters.warranty_expiring_in_days || undefined,
  });
  const { data: items } = useInventoryItemsProcurement({ perPage: 200 });
  const { data: locations } = useLocations();
  const {
    data: history,
    error: historyError,
    isLoading: historyLoading,
    mutate: reloadHistory,
  } = useSerialHistory(historyRow?.id);

  const setFilter = (key) => (event) =>
    setFilters((current) => ({ ...current, [key]: event.target.value }));

  const onRecord = async (event) => {
    event.preventDefault();
    if (!record.inventory_item_id || !Number(record.quantity)) {
      toast.error("Choose an item and enter how many serials to record.");
      return;
    }
    setSaving(true);
    try {
      await serialsApi.record({
        inventory_item_id: Number(record.inventory_item_id),
        quantity: Number(record.quantity),
        location_id: record.location_id ? Number(record.location_id) : undefined,
        warranty_until: record.warranty_until || undefined,
      });
      toast.success("Serials recorded.");
      setRecord({ inventory_item_id: "", quantity: "", location_id: "", warranty_until: "" });
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, "Could not record the serials."));
    } finally {
      setSaving(false);
    }
  };

  const run = async (row, key, action, message) => {
    setBusy(`${key}-${row.id}`);
    try {
      await action();
      toast.success(message);
      mutate();
      if (historyRow?.id === row.id) reloadHistory();
    } catch (err) {
      toast.error(errorMessage(err, "The action failed."));
    } finally {
      setBusy(null);
    }
  };

  const reserve = (row) =>
    run(
      row,
      "reserve",
      () => serialsApi.reserve({ inventory_item_id: row.inventory_item_id, serials: [row.serial] }),
      "Serial reserved."
    );

  const release = (row, target) =>
    run(
      row,
      `release-${target}`,
      () =>
        serialsApi.release({
          inventory_item_id: row.inventory_item_id,
          serials: [row.serial],
          target,
        }),
      target === "returned" ? "Serial marked returned." : "Serial released."
    );

  const mark = (row, status) =>
    run(
      row,
      `mark-${status}`,
      () =>
        serialsApi.markStatus({
          inventory_item_id: row.inventory_item_id,
          serial: row.serial,
          status,
          reason: "Manual status change",
        }),
      `Serial marked ${label(status).toLowerCase()}.`
    );

  const actionsFor = (row) => {
    const status = row.status;
    const buttons = [];
    if (["available", "returned"].includes(status)) {
      buttons.push(
        <GhostButton key="reserve" type="button" disabled={busy === `reserve-${row.id}`} onClick={() => reserve(row)}>
          Reserve
        </GhostButton>
      );
    }
    if (status === "reserved") {
      buttons.push(
        <GhostButton key="release" type="button" onClick={() => release(row, "available")}>
          Release
        </GhostButton>
      );
    }
    if (status === "sold") {
      buttons.push(
        <GhostButton key="return" type="button" onClick={() => release(row, "returned")}>
          Return
        </GhostButton>
      );
    }
    if (["available", "returned"].includes(status)) {
      buttons.push(
        <GhostButton key="defective" type="button" onClick={() => mark(row, "defective")}>
          Defective
        </GhostButton>
      );
    }
    if (["available", "returned", "defective"].includes(status)) {
      buttons.push(
        <GhostButton key="scrapped" type="button" onClick={() => mark(row, "scrapped")}>
          Scrap
        </GhostButton>
      );
    }
    if (status === "defective") {
      buttons.push(
        <GhostButton key="repair" type="button" onClick={() => mark(row, "available")}>
          Back to stock
        </GhostButton>
      );
    }
    buttons.push(
      <GhostButton key="history" type="button" onClick={() => setHistoryRow(row)}>
        <IconHistory size={16} stroke={iconStroke} /> History
      </GhostButton>
    );
    return buttons;
  };

  const columns = [
    {
      key: "serial",
      header: "Serial",
      sortable: true,
      render: (row) => <span className="font-mono text-xs">{row.serial}</span>,
    },
    { key: "item_title", header: "Item", sortable: true, render: (row) => row.item_title || "-" },
    {
      key: "status",
      header: "Status",
      sortable: true,
      render: (row) => <StatusPill status={row.status} label={label(row.status)} />,
    },
    { key: "location_name", header: "Location", sortable: true, render: (row) => row.location_name || "-" },
    {
      key: "warranty_until",
      header: "Warranty until",
      sortable: true,
      render: (row) => shortDate(row.warranty_until),
    },
    {
      key: "actions",
      header: "Actions",
      sortable: false,
      render: (row) => <div className="flex flex-wrap gap-1">{actionsFor(row)}</div>,
    },
  ];

  return (
    <Page>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-2xl text-restro-text">Serial numbers</h3>
          <p className="text-sm text-gray-500">
            Track serialised stock, warranty windows and every status change.
          </p>
        </div>
        <GhostButton type="button" onClick={() => mutate()}>
          <IconRefresh size={16} stroke={iconStroke} /> Refresh
        </GhostButton>
      </div>

      <Card title="Record serials" subtitle="Add serials that arrived without a purchase receipt.">
        <form onSubmit={onRecord} className="grid gap-4 md:grid-cols-5">
          <Field label="Item">
            <select
              className={inputClass}
              value={record.inventory_item_id}
              onChange={(event) => setRecord({ ...record, inventory_item_id: event.target.value })}
            >
              <option value="">Select item</option>
              {items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Quantity">
            <input
              className={inputClass}
              type="number"
              min="1"
              value={record.quantity}
              onChange={(event) => setRecord({ ...record, quantity: event.target.value })}
            />
          </Field>
          <Field label="Location">
            <select
              className={inputClass}
              value={record.location_id}
              onChange={(event) => setRecord({ ...record, location_id: event.target.value })}
            >
              <option value="">Optional</option>
              {locations.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Warranty until">
            <input
              className={inputClass}
              type="date"
              value={record.warranty_until}
              onChange={(event) => setRecord({ ...record, warranty_until: event.target.value })}
            />
          </Field>
          <div className="flex items-end">
            <PrimaryButton type="submit" disabled={saving}>
              <IconPlus size={16} stroke={iconStroke} /> {saving ? "Saving..." : "Record"}
            </PrimaryButton>
          </div>
        </form>
      </Card>

      <Card
        title="Serial register"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <select className={inputClass} value={filters.inventory_item_id} onChange={setFilter("inventory_item_id")}>
              <option value="">All items</option>
              {items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
            <select className={inputClass} value={filters.status} onChange={setFilter("status")}>
              {STATUSES.map((status) => (
                <option key={status} value={status}>
                  {status === "all" ? "All statuses" : label(status)}
                </option>
              ))}
            </select>
            <select
              className={inputClass}
              value={filters.warranty_expiring_in_days}
              onChange={setFilter("warranty_expiring_in_days")}
            >
              <option value="">Any warranty</option>
              <option value="30">Expiring in 30 days</option>
              <option value="60">Expiring in 60 days</option>
              <option value="90">Expiring in 90 days</option>
            </select>
            <input
              className={`${inputClass} w-40`}
              placeholder="Serial contains..."
              value={filters.serial}
              onChange={setFilter("serial")}
            />
          </div>
        }
      >
        <DataTable
          columns={columns}
          rows={serials}
          rowKey="id"
          loading={isLoading}
          error={error}
          onRetry={() => mutate()}
          emptyTitle="No serials match these filters"
          emptyDescription="Record serials or widen the filters to see stock."
          searchable={false}
          pageSize={25}
        />
      </Card>

      <Drawer
        open={Boolean(historyRow)}
        onClose={() => setHistoryRow(null)}
        title={historyRow ? `History for ${historyRow.serial}` : "Serial history"}
        description={historyRow?.item_title || null}
        width="max-w-lg"
      >
        {historyLoading ? <LoadingState label="Loading history..." /> : null}
        {historyError ? (
          <ErrorState
            title="Could not load the history"
            onRetry={() => reloadHistory()}
            retryLabel="Retry"
          />
        ) : null}
        {!historyLoading && !historyError && history ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <p className="text-gray-500">Serial</p>
                <p className="font-mono">{history.serial?.serial}</p>
              </div>
              <div>
                <p className="text-gray-500">Current status</p>
                <StatusPill status={history.serial?.status} label={label(history.serial?.status)} />
              </div>
              <div>
                <p className="text-gray-500">Warranty until</p>
                <p>{shortDate(history.serial?.warranty_until)}</p>
              </div>
              <div>
                <p className="text-gray-500">Location</p>
                <p>{historyRow?.location_name || "-"}</p>
              </div>
            </div>
            {(history.movements || []).length === 0 ? (
              <EmptyState label="No movements yet. Status changes will appear here." />
            ) : (
              <ol className="space-y-3">
                {history.movements.map((movement) => (
                  <li key={movement.id} className="rounded-xl border border-restro-border-green p-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-restro-text">
                        {label(movement.from_status)} → {label(movement.to_status)}
                      </span>
                      <span className="text-xs text-gray-500">{shortDate(movement.created_at)}</span>
                    </div>
                    <p className="mt-1 text-xs text-gray-500">
                      {movement.reference_type || "manual"}
                      {movement.reference_id ? ` #${movement.reference_id}` : ""}
                      {movement.reason ? ` · ${movement.reason}` : ""}
                      {movement.created_by ? ` · ${movement.created_by}` : ""}
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </div>
        ) : null}
      </Drawer>
    </Page>
  );
}
