/**
 * Compare supplier quotations: pick two or more offers, optionally set the
 * reference quantities, rank the offers and award the winner.
 */

import React, { useMemo, useState } from "react";
import { toast } from "react-hot-toast";
import { IconPlus, IconScale, IconTrash } from "@tabler/icons-react";
import Page from "../../../components/Page";
import DataTable from "../../../components/ui/DataTable";
import { iconStroke } from "../../../config/config";
import {
  errorMessage,
  quotationsApi,
  useInventoryItemsProcurement,
  useQuotations,
} from "./api";
import {
  Card,
  EmptyState,
  Field,
  GhostButton,
  PrimaryButton,
  StatusPill,
  inputClass,
} from "./ui";

const label = (value) =>
  String(value || "-")
    .replace(/_/g, " ")
    .replace(/^./, (char) => char.toUpperCase());

const money = (value) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return "-";
  return parsed.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

const emptyReference = { inventory_item_id: "", quantity: "" };

export default function QuotationComparePage() {
  const [selectedIds, setSelectedIds] = useState([]);
  const [references, setReferences] = useState([]);
  const [result, setResult] = useState(null);
  const [comparing, setComparing] = useState(false);
  const [awardingId, setAwardingId] = useState(null);

  const { data: quotations, error, isLoading, mutate } = useQuotations({});
  const { data: items } = useInventoryItemsProcurement({ perPage: 200 });

  const comparable = useMemo(
    () => (quotations || []).filter((quotation) => ["submitted", "received"].includes(quotation.status)),
    [quotations]
  );

  const toggle = (id) =>
    setSelectedIds((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id]
    );

  const updateReference = (index, key, value) =>
    setReferences((current) =>
      current.map((line, lineIndex) => (lineIndex === index ? { ...line, [key]: value } : line))
    );

  const addReference = () => setReferences((current) => [...current, { ...emptyReference }]);
  const removeReference = (index) => setReferences((current) => current.filter((_, i) => i !== index));

  const onCompare = async () => {
    if (selectedIds.length < 2) {
      toast.error("Select at least two quotations to compare.");
      return;
    }
    const referenceItems = references
      .filter((line) => line.inventory_item_id && Number(line.quantity) > 0)
      .map((line) => ({
        inventory_item_id: Number(line.inventory_item_id),
        quantity: Number(line.quantity),
      }));
    setComparing(true);
    try {
      const response = await quotationsApi.compare({
        supplier_quotation_ids: selectedIds,
        reference_items: referenceItems.length ? referenceItems : undefined,
      });
      const payload = response?.data?.data || response?.data || null;
      setResult(payload);
      toast.success("Quotations compared.");
    } catch (err) {
      toast.error(errorMessage(err, "Could not compare the quotations."));
    } finally {
      setComparing(false);
    }
  };

  const onAward = async (row) => {
    if (!row.valid || (row.missing_items || []).length > 0) {
      toast.error("This quotation is expired or misses items and cannot be awarded.");
      return;
    }
    setAwardingId(row.supplier_quotation_id);
    try {
      if (row.status === "submitted") {
        await quotationsApi.transition(row.supplier_quotation_id, { status: "received" });
      }
      await quotationsApi.transition(row.supplier_quotation_id, { status: "awarded" });
      toast.success(`${row.supplier_name || "The quotation"} was awarded.`);
      setResult(null);
      setSelectedIds([]);
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, "Could not award the quotation."));
    } finally {
      setAwardingId(null);
    }
  };

  const ranking = result?.ranking || [];
  const bestId = result?.best_quotation_id ?? null;

  const columns = [
    { key: "rank", header: "#", type: "number", render: (row) => row.rank },
    { key: "supplier_name", header: "Supplier", render: (row) => row.supplier_name || "-" },
    {
      key: "status",
      header: "Status",
      render: (row) => <StatusPill status={row.status} label={label(row.status)} />,
    },
    {
      key: "total_price",
      header: "Total",
      type: "money",
      render: (row) => (row.total_price === null ? "Incomplete" : money(row.total_price)),
    },
    {
      key: "missing_items",
      header: "Missing items",
      type: "number",
      render: (row) => (row.missing_items || []).length,
    },
    {
      key: "lead_time_days",
      header: "Lead time",
      type: "number",
      render: (row) => (row.lead_time_days === null ? "-" : `${row.lead_time_days} d`),
    },
    { key: "payment_terms", header: "Payment terms", render: (row) => row.payment_terms || "-" },
    { key: "payment_terms_score", header: "Terms score", type: "number", render: (row) => row.payment_terms_score },
    { key: "score", header: "Score", type: "number", render: (row) => row.score },
    {
      key: "winner",
      header: "Winner",
      sortable: false,
      render: (row) =>
        row.supplier_quotation_id === bestId ? (
          <span className="badge badge-success badge-sm">Best offer</span>
        ) : row.valid ? (
          "-"
        ) : (
          <span className="badge badge-ghost badge-sm">Expired</span>
        ),
    },
    {
      key: "actions",
      header: "Actions",
      sortable: false,
      render: (row) =>
        row.supplier_quotation_id === bestId ? (
          <PrimaryButton
            type="button"
            disabled={
              awardingId !== null ||
              !row.valid ||
              (row.missing_items || []).length > 0 ||
              ["awarded", "rejected", "expired"].includes(row.status)
            }
            onClick={() => onAward(row)}
          >
            {awardingId === row.supplier_quotation_id ? "Awarding..." : "Award"}
          </PrimaryButton>
        ) : null,
    },
  ];

  return (
    <Page>
      <div className="mb-6">
        <h3 className="text-2xl text-restro-text">Compare quotations</h3>
        <p className="text-sm text-gray-500">
          Pick two or more offers, optionally set the reference quantities, then rank them on price,
          lead time and payment terms.
        </p>
      </div>

      <Card title="Quotations to compare" subtitle="Only submitted and received quotations can be compared.">
        {isLoading ? <p className="text-sm text-gray-500">Loading quotations...</p> : null}
        {error ? <EmptyState label="Could not load the quotations." /> : null}
        {!isLoading && !error && comparable.length === 0 ? (
          <EmptyState label="No submitted or received quotations to compare." />
        ) : null}
        {comparable.length > 0 ? (
          <>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {comparable.map((quotation) => (
                <label
                  key={quotation.id}
                  className="flex cursor-pointer items-center gap-2 rounded-lg border border-restro-border-green px-3 py-2 text-sm text-restro-text hover:bg-restro-button-hover"
                >
                  <input
                    type="checkbox"
                    className="checkbox checkbox-sm"
                    checked={selectedIds.includes(quotation.id)}
                    onChange={() => toggle(quotation.id)}
                  />
                  <span className="flex-1">
                    <span className="block font-medium">
                      {quotation.quotation_number || `#${quotation.id}`} · {quotation.supplier_name || "Supplier"}
                    </span>
                    <span className="block text-xs text-gray-500">
                      {label(quotation.status)} · {money(quotation.sub_total)}
                    </span>
                  </span>
                </label>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <p className="text-sm text-gray-500">{selectedIds.length} selected</p>
              <GhostButton type="button" onClick={() => setSelectedIds(comparable.map((quotation) => quotation.id))}>
                Select all
              </GhostButton>
              <GhostButton type="button" onClick={() => setSelectedIds([])}>
                Clear
              </GhostButton>
            </div>
          </>
        ) : null}
      </Card>

      <Card
        title="Reference quantities"
        subtitle="Optional. Leave empty to compare against the largest quantity quoted for each item."
      >
        <div className="space-y-2">
          {references.length === 0 ? (
            <p className="text-sm text-gray-500">No reference items. The comparison will use the quoted quantities.</p>
          ) : null}
          {references.map((line, index) => (
            <div key={index} className="grid gap-2 sm:grid-cols-[1fr_140px_44px]">
              <select
                className={inputClass}
                value={line.inventory_item_id}
                onChange={(event) => updateReference(index, "inventory_item_id", event.target.value)}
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
                onChange={(event) => updateReference(index, "quantity", event.target.value)}
              />
              <GhostButton type="button" onClick={() => removeReference(index)} aria-label="Remove reference">
                <IconTrash size={16} stroke={iconStroke} />
              </GhostButton>
            </div>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <GhostButton type="button" onClick={addReference}>
            <IconPlus size={16} stroke={iconStroke} /> Add reference item
          </GhostButton>
          <PrimaryButton type="button" disabled={comparing} onClick={onCompare}>
            <IconScale size={16} stroke={iconStroke} />
            {comparing ? " Comparing..." : " Compare selected"}
          </PrimaryButton>
        </div>
      </Card>

      {result ? (
        <Card
          title="Ranking"
          subtitle={`Best offer: ${
            ranking.find((row) => row.supplier_quotation_id === bestId)?.supplier_name || "-"
          }`}
        >
          <DataTable
            columns={columns}
            rows={ranking}
            rowKey="supplier_quotation_id"
            loading={false}
            error={null}
            emptyTitle="Nothing to rank"
            searchable={false}
            pageSize={10}
          />
        </Card>
      ) : null}
    </Page>
  );
}
