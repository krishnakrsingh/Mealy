/**
 * Keg board and keg changes: see what is on tap, record tap-in/tap-out/returns
 * and review the sold and lost quantities of each keg.
 */

import React, { useMemo, useState } from "react";
import { toast } from "react-hot-toast";
import { IconBeer, IconRefresh } from "@tabler/icons-react";
import Page from "../../../components/Page";
import DataTable from "../../../components/ui/DataTable";
import { iconStroke } from "../../../config/config";
import {
  barApi,
  errorMessage,
  useInventoryItemsProcurement,
  useKegBoard,
  useKegChanges,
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

const CHANGE_TYPES = [
  { value: "tap_in", label: "Tap in" },
  { value: "tap_out", label: "Tap out" },
  { value: "return", label: "Return" },
];

const UNITS = ["l", "ml", "cl", "oz"];

const number = (value, suffix = "") => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return "-";
  return `${parsed.toLocaleString(undefined, { maximumFractionDigits: 4 })}${suffix}`;
};

const label = (value) =>
  String(value || "-")
    .replace(/_/g, " ")
    .replace(/^./, (char) => char.toUpperCase());

const shortDate = (value) => (value ? String(value).replace("T", " ").slice(0, 16) : "-");

const emptyForm = {
  inventory_item_id: "",
  keg_code: "",
  change_type: "tap_in",
  full_quantity: "",
  remaining_quantity: "",
  register_sold: "",
  unit: "l",
  reason: "",
};

export default function KegsPage() {
  const [outletId, setOutletId] = useState("");
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  const { data: outlets } = useOutlets();
  const { data: items } = useInventoryItemsProcurement({ perPage: 200 });
  const {
    data: board,
    error: boardError,
    isLoading: boardLoading,
    mutate: reloadBoard,
  } = useKegBoard(outletId ? { outlet_id: Number(outletId) } : {});
  const {
    data: changes,
    error: changesError,
    isLoading: changesLoading,
    mutate: reloadChanges,
  } = useKegChanges(outletId ? { outlet_id: Number(outletId) } : {});

  const totals = useMemo(
    () =>
      (board || []).reduce(
        (acc, row) => ({
          onTap: acc.onTap + (Number(row.on_tap_quantity) || 0),
          lost: acc.lost + (Number(row.lost_quantity) || 0),
          sold: acc.sold + (Number(row.sold_quantity) || 0),
        }),
        { onTap: 0, lost: 0, sold: 0 }
      ),
    [board]
  );

  const setField = (key, value) => setForm((current) => ({ ...current, [key]: value }));

  const onItemChange = (value) => {
    const item = (items || []).find((entry) => String(entry.id) === String(value));
    setForm((current) => ({
      ...current,
      inventory_item_id: value,
      unit: item?.unit || current.unit,
    }));
  };

  const onSubmit = async (event) => {
    event.preventDefault();
    if (!form.inventory_item_id) {
      toast.error("Pick the keg item.");
      return;
    }
    const full = Number(form.full_quantity);
    const remaining = Number(form.remaining_quantity || 0);
    if (!Number.isFinite(full) || full <= 0) {
      toast.error("Enter the full keg quantity.");
      return;
    }
    if (form.change_type !== "tap_in" && remaining > full) {
      toast.error("The remaining quantity cannot exceed the full keg quantity.");
      return;
    }
    setSaving(true);
    try {
      await barApi.recordKegChange({
        inventory_item_id: Number(form.inventory_item_id),
        outlet_id: outletId ? Number(outletId) : undefined,
        keg_code: form.keg_code || undefined,
        change_type: form.change_type,
        full_quantity: full,
        remaining_quantity: form.change_type === "tap_in" ? undefined : remaining,
        register_sold:
          form.change_type === "tap_in" || form.register_sold === ""
            ? undefined
            : Number(form.register_sold),
        unit: form.unit,
        reason: form.reason || undefined,
      });
      toast.success("Keg change recorded.");
      setForm((current) => ({ ...emptyForm, unit: current.unit }));
      reloadBoard();
      reloadChanges();
    } catch (err) {
      toast.error(errorMessage(err, "Could not record the keg change."));
    } finally {
      setSaving(false);
    }
  };

  const boardColumns = [
    { key: "item_title", header: "Keg item", render: (row) => row.item_title || "-" },
    {
      key: "on_tap_quantity",
      header: "On tap",
      type: "number",
      render: (row) => number(row.on_tap_quantity, ` ${row.stock_unit || ""}`),
    },
    {
      key: "tapped_in",
      header: "Tapped in",
      type: "number",
      render: (row) => number(row.tapped_in),
    },
    { key: "sold_quantity", header: "Sold", type: "number", render: (row) => number(row.sold_quantity) },
    { key: "lost_quantity", header: "Lost", type: "number", render: (row) => number(row.lost_quantity) },
    {
      key: "loss_percent",
      header: "Loss %",
      type: "number",
      render: (row) => number(row.loss_percent, "%"),
    },
    { key: "change_count", header: "Changes", type: "number", render: (row) => row.change_count ?? 0 },
    { key: "last_change_at", header: "Last change", render: (row) => shortDate(row.last_change_at) },
  ];

  const changeColumns = [
    { key: "created_at", header: "When", render: (row) => shortDate(row.created_at) },
    { key: "item_title", header: "Item", render: (row) => row.item_title || "-" },
    { key: "keg_code", header: "Keg", render: (row) => row.keg_code || "-" },
    { key: "change_type", header: "Type", render: (row) => label(row.change_type) },
    { key: "full_quantity", header: "Full", type: "number", render: (row) => number(row.full_quantity) },
    {
      key: "remaining_quantity",
      header: "Remaining",
      type: "number",
      render: (row) => number(row.remaining_quantity),
    },
    { key: "sold_quantity", header: "Sold", type: "number", render: (row) => number(row.sold_quantity) },
    { key: "lost_quantity", header: "Lost", type: "number", render: (row) => number(row.lost_quantity) },
    { key: "reason", header: "Reason", render: (row) => row.reason || "-" },
  ];

  return (
    <Page>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-2xl text-restro-text">Kegs</h3>
          <p className="text-sm text-gray-500">
            Track what is on tap, record keg changes and see how much each keg sold or lost.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            className={inputClass}
            value={outletId}
            onChange={(event) => setOutletId(event.target.value)}
          >
            <option value="">All outlets</option>
            {(outlets || []).map((outlet) => (
              <option key={outlet.id} value={outlet.id}>
                {outlet.name}
              </option>
            ))}
          </select>
          <GhostButton
            type="button"
            onClick={() => {
              reloadBoard();
              reloadChanges();
            }}
          >
            <IconRefresh size={16} stroke={iconStroke} /> Refresh
          </GhostButton>
        </div>
      </div>

      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        <StatTile label="On tap" value={number(totals.onTap)} />
        <StatTile label="Sold" value={number(totals.sold)} tone="good" />
        <StatTile label="Lost" value={number(totals.lost)} tone="bad" />
      </div>

      <Card
        title="Record a keg change"
        subtitle="Tap in adds a keg to stock. Tap out and return calculate the sold and lost quantities."
      >
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            <Field label="Keg item">
              <select
                className={inputClass}
                value={form.inventory_item_id}
                onChange={(event) => onItemChange(event.target.value)}
              >
                <option value="">Select item</option>
                {(items || []).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Keg code">
              <input
                className={inputClass}
                placeholder="e.g. KEG-0042"
                value={form.keg_code}
                onChange={(event) => setField("keg_code", event.target.value)}
              />
            </Field>
            <Field label="Change type">
              <select
                className={inputClass}
                value={form.change_type}
                onChange={(event) => setField("change_type", event.target.value)}
              >
                {CHANGE_TYPES.map((type) => (
                  <option key={type.value} value={type.value}>
                    {type.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Full quantity">
              <input
                className={inputClass}
                type="number"
                min="0"
                step="0.0001"
                value={form.full_quantity}
                onChange={(event) => setField("full_quantity", event.target.value)}
              />
            </Field>
            <Field label="Remaining quantity">
              <input
                className={inputClass}
                type="number"
                min="0"
                step="0.0001"
                value={form.remaining_quantity}
                onChange={(event) => setField("remaining_quantity", event.target.value)}
                disabled={form.change_type === "tap_in"}
              />
            </Field>
            <Field label="Unit">
              <select
                className={inputClass}
                value={form.unit}
                onChange={(event) => setField("unit", event.target.value)}
              >
                {UNITS.map((unit) => (
                  <option key={unit} value={unit}>
                    {unit}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          {form.change_type !== "tap_in" ? (
            <Field
              label="Register sold quantity"
              hint="Leave blank to treat every dispensed unit as sold. Any difference becomes loss."
            >
              <input
                className={inputClass}
                type="number"
                min="0"
                step="0.0001"
                placeholder="Optional sold quantity"
                value={form.register_sold}
                onChange={(event) => setField("register_sold", event.target.value)}
              />
            </Field>
          ) : null}
          <Field label="Reason / note">
            <input
              className={inputClass}
              placeholder="Optional reason for the change"
              value={form.reason}
              onChange={(event) => setField("reason", event.target.value)}
            />
          </Field>
          <PrimaryButton type="submit" disabled={saving}>
            <IconBeer size={16} stroke={iconStroke} />
            {saving ? " Saving..." : " Record change"}
          </PrimaryButton>
        </form>
      </Card>

      <Card title="Keg board" subtitle="Current on-tap position per keg item.">
        <DataTable
          columns={boardColumns}
          rows={board}
          rowKey="inventory_item_id"
          loading={boardLoading}
          error={boardError}
          onRetry={() => reloadBoard()}
          emptyTitle="No keg activity yet"
          emptyDescription="Record a tap-in to put the first keg on the board."
          searchable={false}
          pageSize={10}
        />
      </Card>

      <Card title="Keg changes" subtitle="The latest 200 keg movements.">
        <DataTable
          columns={changeColumns}
          rows={changes}
          rowKey="id"
          loading={changesLoading}
          error={changesError}
          onRetry={() => reloadChanges()}
          emptyTitle="No keg changes yet"
          emptyDescription="Tap-in, tap-out and return movements appear here."
          searchable={false}
          pageSize={10}
        />
      </Card>
    </Page>
  );
}
