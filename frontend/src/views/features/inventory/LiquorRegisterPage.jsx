/**
 * Liquor register: every bottle movement in and out of the bar, with filters,
 * a manual movement form and a client-side CSV export.
 */

import React, { useMemo, useState } from "react";
import { toast } from "react-hot-toast";
import { IconDownload, IconRefresh } from "@tabler/icons-react";
import Page from "../../../components/Page";
import DataTable from "../../../components/ui/DataTable";
import { iconStroke } from "../../../config/config";
import {
  barApi,
  errorMessage,
  useInventoryItemsProcurement,
  useLiquorRegister,
  useLocations,
  useOutlets,
} from "./api";
import {
  Card,
  Field,
  GhostButton,
  PrimaryButton,
  StatTile,
  inputClass,
} from "./ui";

const MOVEMENT_TYPES = [
  "receipt",
  "sale",
  "wastage",
  "transfer_in",
  "transfer_out",
  "adjustment",
];

const FILTER_MOVEMENT_TYPES = [
  "all",
  ...MOVEMENT_TYPES,
  "bar_count",
  "keg_change",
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

const emptyForm = {
  inventory_item_id: "",
  outlet_id: "",
  location_id: "",
  movement_type: "receipt",
  quantity_in: "",
  quantity_out: "",
  unit_cost: "",
  reference_type: "",
  reference_id: "",
  note: "",
};

const escapeCsv = (value) => {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

const downloadCsv = (rows) => {
  const headers = [
    "created_at",
    "item_title",
    "movement_type",
    "quantity_in",
    "quantity_out",
    "balance_after",
    "unit_cost",
    "reference_type",
    "reference_id",
    "note",
  ];
  const lines = [headers.join(",")];
  (rows || []).forEach((row) => {
    lines.push(headers.map((header) => escapeCsv(row[header])).join(","));
  });
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `liquor-register-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

export default function LiquorRegisterPage() {
  const [filters, setFilters] = useState({
    outlet_id: "",
    inventory_item_id: "",
    movement_type: "all",
    from: "",
    to: "",
  });
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  const { data: outlets } = useOutlets();
  const { data: locations } = useLocations();
  const { data: items } = useInventoryItemsProcurement({ perPage: 200 });
  const {
    data: rows,
    summary,
    error,
    isLoading,
    mutate,
  } = useLiquorRegister({
    outlet_id: filters.outlet_id || undefined,
    inventory_item_id: filters.inventory_item_id || undefined,
    movement_type: filters.movement_type === "all" ? undefined : filters.movement_type,
    from: filters.from || undefined,
    to: filters.to || undefined,
  });

  const totals = useMemo(
    () => ({
      count: summary?.movement_count ?? (rows || []).length,
      totalIn: summary?.total_in ?? 0,
      totalOut: summary?.total_out ?? 0,
    }),
    [summary, rows]
  );

  const setFilter = (key, value) => setFilters((current) => ({ ...current, [key]: value }));
  const setField = (key, value) => setForm((current) => ({ ...current, [key]: value }));

  const onSubmit = async (event) => {
    event.preventDefault();
    if (!form.inventory_item_id) {
      toast.error("Pick the liquor item.");
      return;
    }
    const quantityIn = Number(form.quantity_in || 0);
    const quantityOut = Number(form.quantity_out || 0);
    if (quantityIn <= 0 && quantityOut <= 0) {
      toast.error("Enter a quantity in or a quantity out.");
      return;
    }
    if (quantityIn > 0 && quantityOut > 0) {
      toast.error("Use either quantity in or quantity out for one movement.");
      return;
    }
    setSaving(true);
    try {
      await barApi.recordLiquorMovement({
        inventory_item_id: Number(form.inventory_item_id),
        outlet_id: form.outlet_id ? Number(form.outlet_id) : undefined,
        location_id: form.location_id ? Number(form.location_id) : undefined,
        movement_type: form.movement_type,
        quantity_in: quantityIn || 0,
        quantity_out: quantityOut || 0,
        unit_cost: form.unit_cost ? Number(form.unit_cost) : undefined,
        reference_type: form.reference_type || undefined,
        reference_id: form.reference_id || undefined,
        note: form.note || undefined,
      });
      toast.success("Liquor movement recorded.");
      setForm((current) => ({ ...emptyForm, outlet_id: current.outlet_id, location_id: current.location_id }));
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, "Could not record the movement."));
    } finally {
      setSaving(false);
    }
  };

  const columns = [
    { key: "created_at", header: "When", render: (row) => shortDate(row.created_at) },
    { key: "outlet_name", header: "Outlet", render: (row) => row.outlet_name || "-" },
    { key: "item_title", header: "Item", render: (row) => row.item_title || "-" },
    { key: "movement_type", header: "Type", render: (row) => label(row.movement_type) },
    { key: "quantity_in", header: "In", type: "number", render: (row) => number(row.quantity_in) },
    { key: "quantity_out", header: "Out", type: "number", render: (row) => number(row.quantity_out) },
    {
      key: "balance_after",
      header: "Balance after",
      type: "number",
      render: (row) => number(row.balance_after),
    },
    { key: "unit_cost", header: "Unit cost", type: "money", render: (row) => number(row.unit_cost) },
    {
      key: "reference",
      header: "Reference",
      render: (row) =>
        row.reference_type || row.reference_id
          ? `${row.reference_type || "-"} ${row.reference_id ? `#${row.reference_id}` : ""}`.trim()
          : "-",
    },
    { key: "note", header: "Note", render: (row) => row.note || "-" },
  ];

  return (
    <Page>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-2xl text-restro-text">Liquor register</h3>
          <p className="text-sm text-gray-500">
            Every bottle movement, in and out, with a running balance and exportable history.
          </p>
        </div>
        <div className="flex gap-2">
          <GhostButton type="button" onClick={() => mutate()}>
            <IconRefresh size={16} stroke={iconStroke} /> Refresh
          </GhostButton>
          <GhostButton type="button" onClick={() => downloadCsv(rows)} disabled={!rows?.length}>
            <IconDownload size={16} stroke={iconStroke} /> Export CSV
          </GhostButton>
        </div>
      </div>

      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        <StatTile label="Movements" value={totals.count} />
        <StatTile label="Total in" value={number(totals.totalIn)} tone="good" />
        <StatTile label="Total out" value={number(totals.totalOut)} tone="bad" />
      </div>

      <Card title="Record a movement" subtitle="Use quantity in for deliveries and quantity out for issues, sales or wastage.">
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            <Field label="Item">
              <select
                className={inputClass}
                value={form.inventory_item_id}
                onChange={(event) => setField("inventory_item_id", event.target.value)}
              >
                <option value="">Select item</option>
                {(items || []).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Outlet">
              <select
                className={inputClass}
                value={form.outlet_id}
                onChange={(event) => setField("outlet_id", event.target.value)}
              >
                <option value="">No outlet</option>
                {(outlets || []).map((outlet) => (
                  <option key={outlet.id} value={outlet.id}>
                    {outlet.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Location">
              <select
                className={inputClass}
                value={form.location_id}
                onChange={(event) => setField("location_id", event.target.value)}
              >
                <option value="">No location</option>
                {(locations || []).map((location) => (
                  <option key={location.id} value={location.id}>
                    {location.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Movement type">
              <select
                className={inputClass}
                value={form.movement_type}
                onChange={(event) => setField("movement_type", event.target.value)}
              >
                {MOVEMENT_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {label(type)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Quantity in">
              <input
                className={inputClass}
                type="number"
                min="0"
                step="0.0001"
                value={form.quantity_in}
                onChange={(event) => setField("quantity_in", event.target.value)}
              />
            </Field>
            <Field label="Quantity out">
              <input
                className={inputClass}
                type="number"
                min="0"
                step="0.0001"
                value={form.quantity_out}
                onChange={(event) => setField("quantity_out", event.target.value)}
              />
            </Field>
            <Field label="Unit cost">
              <input
                className={inputClass}
                type="number"
                min="0"
                step="0.01"
                value={form.unit_cost}
                onChange={(event) => setField("unit_cost", event.target.value)}
              />
            </Field>
            <Field label="Reference type">
              <input
                className={inputClass}
                placeholder="e.g. purchase_order"
                value={form.reference_type}
                onChange={(event) => setField("reference_type", event.target.value)}
              />
            </Field>
            <Field label="Reference id">
              <input
                className={inputClass}
                placeholder="e.g. 1042"
                value={form.reference_id}
                onChange={(event) => setField("reference_id", event.target.value)}
              />
            </Field>
          </div>
          <Field label="Note">
            <input
              className={inputClass}
              placeholder="Optional note"
              value={form.note}
              onChange={(event) => setField("note", event.target.value)}
            />
          </Field>
          <PrimaryButton type="submit" disabled={saving}>
            {saving ? "Saving..." : "Record movement"}
          </PrimaryButton>
        </form>
      </Card>

      <Card
        title="Register"
        actions={
          <div className="flex flex-wrap gap-2">
            <select
              className={inputClass}
              value={filters.outlet_id}
              onChange={(event) => setFilter("outlet_id", event.target.value)}
            >
              <option value="">All outlets</option>
              {(outlets || []).map((outlet) => (
                <option key={outlet.id} value={outlet.id}>
                  {outlet.name}
                </option>
              ))}
            </select>
            <select
              className={inputClass}
              value={filters.inventory_item_id}
              onChange={(event) => setFilter("inventory_item_id", event.target.value)}
            >
              <option value="">All items</option>
              {(items || []).map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
            <select
              className={inputClass}
              value={filters.movement_type}
              onChange={(event) => setFilter("movement_type", event.target.value)}
            >
              {FILTER_MOVEMENT_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type === "all" ? "All types" : label(type)}
                </option>
              ))}
            </select>
            <input
              className={inputClass}
              type="date"
              value={filters.from}
              onChange={(event) => setFilter("from", event.target.value)}
            />
            <input
              className={inputClass}
              type="date"
              value={filters.to}
              onChange={(event) => setFilter("to", event.target.value)}
            />
          </div>
        }
      >
        <DataTable
          columns={columns}
          rows={rows}
          rowKey="id"
          loading={isLoading}
          error={error}
          onRetry={() => mutate()}
          emptyTitle="No movements in this range"
          emptyDescription="Record a movement or widen the filters."
          searchable={false}
          pageSize={25}
        />
      </Card>
    </Page>
  );
}
