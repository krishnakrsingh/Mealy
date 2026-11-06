/**
 * Supplier quotations: capture what each supplier quoted, track validity and
 * move a quotation through submit, receive, award, reject and expire.
 */

import React, { useState } from "react";
import { toast } from "react-hot-toast";
import { IconEye, IconPlus, IconRefresh, IconTrash } from "@tabler/icons-react";
import Page from "../../../components/Page";
import DataTable from "../../../components/ui/DataTable";
import { iconStroke } from "../../../config/config";
import {
  errorMessage,
  quotationsApi,
  useInventoryItemsProcurement,
  useQuotation,
  useQuotations,
  useSuppliers,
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

const STATUSES = ["all", "draft", "submitted", "received", "awarded", "rejected", "expired"];

const label = (value) =>
  String(value || "-")
    .replace(/_/g, " ")
    .replace(/^./, (char) => char.toUpperCase());

const money = (value) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return "-";
  return parsed.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

const shortDate = (value) => (value ? String(value).slice(0, 10) : "-");

const emptyLine = { inventory_item_id: "", quantity: "", unit_price: "" };

export default function QuotationsPage() {
  const [status, setStatus] = useState("all");
  const [supplierFilter, setSupplierFilter] = useState("");
  const [form, setForm] = useState({
    supplier_id: "",
    quotation_date: "",
    valid_until: "",
    lead_time_days: "",
    payment_terms: "",
    notes: "",
  });
  const [lines, setLines] = useState([{ ...emptyLine }]);
  const [saving, setSaving] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [busy, setBusy] = useState(false);

  const { data: suppliers } = useSuppliers();
  const { data: items } = useInventoryItemsProcurement({ perPage: 200 });
  const {
    data: quotations,
    error,
    isLoading,
    mutate: reloadList,
  } = useQuotations({
    status: status === "all" ? undefined : status,
    supplier_id: supplierFilter || undefined,
  });
  const {
    data: detail,
    error: detailError,
    isLoading: detailLoading,
    mutate: reloadDetail,
  } = useQuotation(selectedId);

  const updateLine = (index, key, value) =>
    setLines((current) =>
      current.map((line, lineIndex) => (lineIndex === index ? { ...line, [key]: value } : line))
    );

  const addLine = () => setLines((current) => [...current, { ...emptyLine }]);
  const removeLine = (index) =>
    setLines((current) => (current.length === 1 ? current : current.filter((_, i) => i !== index)));

  const lineTotal = (line) => (Number(line.quantity) || 0) * (Number(line.unit_price) || 0);

  const subTotal = lines.reduce((sum, line) => sum + lineTotal(line), 0);

  const onCreate = async (event) => {
    event.preventDefault();
    if (!form.supplier_id) {
      toast.error("Pick the supplier.");
      return;
    }
    const payloadLines = lines
      .filter((line) => line.inventory_item_id && Number(line.quantity) > 0)
      .map((line) => ({
        inventory_item_id: Number(line.inventory_item_id),
        quantity: Number(line.quantity),
        unit_price: Number(line.unit_price) || 0,
      }));
    if (!payloadLines.length) {
      toast.error("Add at least one quoted item.");
      return;
    }
    setSaving(true);
    try {
      const created = await quotationsApi.create({
        supplier_id: Number(form.supplier_id),
        quotation_date: form.quotation_date || undefined,
        valid_until: form.valid_until || undefined,
        lead_time_days: form.lead_time_days ? Number(form.lead_time_days) : undefined,
        payment_terms: form.payment_terms || undefined,
        notes: form.notes || undefined,
        items: payloadLines,
      });
      toast.success("Quotation created.");
      const id = created?.data?.data?.id || created?.data?.id;
      setForm({
        supplier_id: "",
        quotation_date: "",
        valid_until: "",
        lead_time_days: "",
        payment_terms: "",
        notes: "",
      });
      setLines([{ ...emptyLine }]);
      reloadList();
      if (id) setSelectedId(id);
    } catch (err) {
      toast.error(errorMessage(err, "Could not create the quotation."));
    } finally {
      setSaving(false);
    }
  };

  const transition = async (nextStatus) => {
    setBusy(true);
    try {
      await quotationsApi.transition(selectedId, { status: nextStatus });
      toast.success(`Quotation moved to ${label(nextStatus)}.`);
      reloadDetail();
      reloadList();
    } catch (err) {
      toast.error(errorMessage(err, "Could not update the quotation."));
    } finally {
      setBusy(false);
    }
  };

  const columns = [
    {
      key: "quotation_number",
      header: "Quotation",
      render: (row) => <span className="font-mono text-xs">{row.quotation_number || `#${row.id}`}</span>,
    },
    { key: "supplier_name", header: "Supplier", render: (row) => row.supplier_name || "-" },
    { key: "status", header: "Status", render: (row) => <StatusPill status={row.status} label={label(row.status)} /> },
    { key: "quotation_date", header: "Quoted", render: (row) => shortDate(row.quotation_date) },
    { key: "valid_until", header: "Valid until", render: (row) => shortDate(row.valid_until) },
    { key: "lead_time_days", header: "Lead time", type: "number", render: (row) => `${row.lead_time_days ?? "-"} d` },
    { key: "sub_total", header: "Subtotal", type: "money", render: (row) => money(row.sub_total) },
    { key: "item_count", header: "Items", type: "number", render: (row) => row.item_count ?? 0 },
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

  return (
    <Page>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-2xl text-restro-text">Supplier quotations</h3>
          <p className="text-sm text-gray-500">
            Record supplier prices, track validity and award the best offer.
          </p>
        </div>
        <GhostButton type="button" onClick={() => reloadList()}>
          <IconRefresh size={16} stroke={iconStroke} /> Refresh
        </GhostButton>
      </div>

      <Card title="New quotation" subtitle="Capture the supplier's prices, lead time and payment terms.">
        <form onSubmit={onCreate} className="space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            <Field label="Supplier">
              <select
                className={inputClass}
                value={form.supplier_id}
                onChange={(event) => setForm((current) => ({ ...current, supplier_id: event.target.value }))}
              >
                <option value="">Select supplier</option>
                {(suppliers || []).map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>
                    {supplier.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Quotation date">
              <input
                className={inputClass}
                type="date"
                value={form.quotation_date}
                onChange={(event) => setForm((current) => ({ ...current, quotation_date: event.target.value }))}
              />
            </Field>
            <Field label="Valid until">
              <input
                className={inputClass}
                type="date"
                value={form.valid_until}
                onChange={(event) => setForm((current) => ({ ...current, valid_until: event.target.value }))}
              />
            </Field>
            <Field label="Lead time (days)">
              <input
                className={inputClass}
                type="number"
                min="0"
                value={form.lead_time_days}
                onChange={(event) => setForm((current) => ({ ...current, lead_time_days: event.target.value }))}
              />
            </Field>
            <Field label="Payment terms">
              <input
                className={inputClass}
                placeholder="e.g. Net 30"
                value={form.payment_terms}
                onChange={(event) => setForm((current) => ({ ...current, payment_terms: event.target.value }))}
              />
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
              <div key={index} className="grid gap-2 sm:grid-cols-[1fr_120px_140px_44px]">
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
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="Unit price"
                  value={line.unit_price}
                  onChange={(event) => updateLine(index, "unit_price", event.target.value)}
                />
                <GhostButton type="button" onClick={() => removeLine(index)} aria-label="Remove line">
                  <IconTrash size={16} stroke={iconStroke} />
                </GhostButton>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-gray-500">Subtotal: {money(subTotal)}</p>
            <div className="flex gap-2">
              <GhostButton type="button" onClick={addLine}>
                <IconPlus size={16} stroke={iconStroke} /> Add item
              </GhostButton>
              <PrimaryButton type="submit" disabled={saving}>
                {saving ? "Creating..." : "Create quotation"}
              </PrimaryButton>
            </div>
          </div>
        </form>
      </Card>

      <Card
        title="Quotations"
        actions={
          <div className="flex flex-wrap gap-2">
            <select className={inputClass} value={status} onChange={(event) => setStatus(event.target.value)}>
              {STATUSES.map((entry) => (
                <option key={entry} value={entry}>
                  {entry === "all" ? "All statuses" : label(entry)}
                </option>
              ))}
            </select>
            <select
              className={inputClass}
              value={supplierFilter}
              onChange={(event) => setSupplierFilter(event.target.value)}
            >
              <option value="">All suppliers</option>
              {(suppliers || []).map((supplier) => (
                <option key={supplier.id} value={supplier.id}>
                  {supplier.name}
                </option>
              ))}
            </select>
          </div>
        }
      >
        <DataTable
          columns={columns}
          rows={quotations}
          rowKey="id"
          loading={isLoading}
          error={error}
          onRetry={() => reloadList()}
          emptyTitle="No quotations yet"
          emptyDescription="Create one above to record a supplier's offer."
          searchable={false}
          pageSize={15}
        />
      </Card>

      {selectedId ? (
        <Card
          title={detail ? detail.quotation_number || `Quotation #${selectedId}` : "Quotation"}
          subtitle={detail ? detail.supplier_name || null : null}
          actions={
            <GhostButton type="button" onClick={() => setSelectedId(null)}>
              Close
            </GhostButton>
          }
        >
          {detailLoading ? <LoadingState label="Loading quotation..." /> : null}
          {detailError ? (
            <EmptyState label="Could not load the quotation." action={<GhostButton onClick={() => reloadDetail()}>Retry</GhostButton>} />
          ) : null}
          {!detailLoading && !detailError && detail ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <StatusPill status={detail.status} label={label(detail.status)} />
                <span className="text-gray-500">Quoted: {shortDate(detail.quotation_date)}</span>
                <span className="text-gray-500">Valid until: {shortDate(detail.valid_until)}</span>
                <span className="text-gray-500">Lead time: {detail.lead_time_days ?? "-"} days</span>
                <span className="text-gray-500">Payment: {detail.payment_terms || "-"}</span>
                <span className="text-gray-500">Subtotal: {money(detail.sub_total)}</span>
              </div>

              {(detail.items || []).length === 0 ? (
                <EmptyState label="No items on this quotation." />
              ) : (
                <div className="overflow-x-auto">
                  <table className="table table-sm w-full">
                    <thead>
                      <tr>
                        <th>Item</th>
                        <th>Quantity</th>
                        <th>Unit price</th>
                        <th>Line total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(detail.items || []).map((item) => (
                        <tr key={item.id}>
                          <td>{item.item_title}</td>
                          <td>
                            {Number(item.quantity).toLocaleString()} {item.item_unit || ""}
                          </td>
                          <td>{money(item.unit_price)}</td>
                          <td>{money(item.line_total)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {detail.notes ? <p className="text-sm text-gray-500">Notes: {detail.notes}</p> : null}

              <div className="flex flex-wrap gap-2">
                {detail.status === "draft" ? (
                  <PrimaryButton type="button" disabled={busy} onClick={() => transition("submitted")}>
                    Submit
                  </PrimaryButton>
                ) : null}
                {detail.status === "submitted" ? (
                  <PrimaryButton type="button" disabled={busy} onClick={() => transition("received")}>
                    Mark received
                  </PrimaryButton>
                ) : null}
                {detail.status === "received" ? (
                  <PrimaryButton type="button" disabled={busy} onClick={() => transition("awarded")}>
                    Award
                  </PrimaryButton>
                ) : null}
                {["submitted", "received"].includes(detail.status) ? (
                  <>
                    <GhostButton type="button" disabled={busy} onClick={() => transition("rejected")}>
                      Reject
                    </GhostButton>
                    <GhostButton type="button" disabled={busy} onClick={() => transition("expired")}>
                      Mark expired
                    </GhostButton>
                  </>
                ) : null}
              </div>
            </div>
          ) : null}
        </Card>
      ) : null}
    </Page>
  );
}
