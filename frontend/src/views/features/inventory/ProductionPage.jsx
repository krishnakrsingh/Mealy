/**
 * Production batches: plan a prep or repack batch, complete it with the
 * actual yield and review the expected vs actual result.
 */

import React, { useMemo, useState } from "react";
import { toast } from "react-hot-toast";
import { IconEye, IconPlus, IconRefresh, IconTrash } from "@tabler/icons-react";
import Page from "../../../components/Page";
import DataTable from "../../../components/ui/DataTable";
import Modal from "../../../components/ui/Modal";
import { iconStroke } from "../../../config/config";
import {
  errorMessage,
  productionApi,
  useInventoryItemsProcurement,
  useLocations,
  useProductionBatch,
  useProductionBatches,
  useWastageReasons,
  useYieldVariance,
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

const label = (value) =>
  String(value || "-")
    .replace(/_/g, " ")
    .replace(/^./, (char) => char.toUpperCase());

const number = (value, suffix = "") => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return "-";
  return `${parsed.toLocaleString(undefined, { maximumFractionDigits: 4 })}${suffix}`;
};

export default function ProductionPage() {
  const [type, setType] = useState("produce");
  const [locationId, setLocationId] = useState("");
  const [notes, setNotes] = useState("");
  const [inputs, setInputs] = useState([{ inventory_item_id: "", quantity: "" }]);
  const [outputItemId, setOutputItemId] = useState("");
  const [outputQuantity, setOutputQuantity] = useState("");
  const [yieldPercent, setYieldPercent] = useState("");
  const [saving, setSaving] = useState(false);
  const [detailId, setDetailId] = useState(null);
  const [produced, setProduced] = useState("");
  const [wastageReasonId, setWastageReasonId] = useState("");
  const [completing, setCompleting] = useState(false);

  const { data: batches, error, isLoading, mutate } = useProductionBatches();
  const { data: variance } = useYieldVariance();
  const { data: items } = useInventoryItemsProcurement({ perPage: 200 });
  const { data: locations } = useLocations();
  const { data: reasons } = useWastageReasons();
  const {
    data: detail,
    error: detailError,
    isLoading: detailLoading,
    mutate: reloadDetail,
  } = useProductionBatch(detailId);

  const totalInput = useMemo(
    () =>
      inputs.reduce((sum, line) => {
        const value = Number(line.quantity);
        return sum + (Number.isFinite(value) ? value : 0);
      }, 0),
    [inputs]
  );

  const plannedYield =
    totalInput > 0 && Number(outputQuantity) > 0
      ? Math.round((Number(outputQuantity) / totalInput) * 10000) / 100
      : 0;

  const setInput = (index, key) => (event) =>
    setInputs((current) =>
      current.map((line, i) => (i === index ? { ...line, [key]: event.target.value } : line))
    );

  const onYieldChange = (event) => {
    const value = event.target.value;
    setYieldPercent(value);
    const percent = Number(value);
    if (totalInput > 0 && percent > 0) {
      setOutputQuantity(String(Math.round(totalInput * (percent / 100) * 10000) / 10000));
    }
  };

  const onCreate = async (event) => {
    event.preventDefault();
    const payloadInputs = inputs
      .filter((line) => line.inventory_item_id && Number(line.quantity) > 0)
      .map((line) => ({
        inventory_item_id: Number(line.inventory_item_id),
        role: "input",
        quantity: Number(line.quantity),
      }));
    if (!payloadInputs.length) {
      toast.error("Add at least one input item with a quantity.");
      return;
    }
    if (!outputItemId || Number(outputQuantity) <= 0) {
      toast.error("Choose the output item and its expected quantity.");
      return;
    }
    setSaving(true);
    try {
      const created = await productionApi.create({
        type,
        location_id: locationId ? Number(locationId) : undefined,
        notes: notes || undefined,
        items: [
          ...payloadInputs,
          {
            inventory_item_id: Number(outputItemId),
            role: "output",
            quantity: Number(outputQuantity),
          },
        ],
      });
      toast.success("Production batch created.");
      setInputs([{ inventory_item_id: "", quantity: "" }]);
      setOutputItemId("");
      setOutputQuantity("");
      setYieldPercent("");
      setNotes("");
      mutate();
      const id = created?.data?.data?.id || created?.data?.id;
      if (id) setDetailId(id);
    } catch (err) {
      toast.error(errorMessage(err, "Could not create the batch."));
    } finally {
      setSaving(false);
    }
  };

  const onComplete = async () => {
    if (!detail || Number(produced) <= 0) {
      toast.error("Enter the actual produced quantity.");
      return;
    }
    setCompleting(true);
    try {
      await productionApi.complete(detail.id, {
        produced_quantity: Number(produced),
        wastage_reason_id: wastageReasonId ? Number(wastageReasonId) : undefined,
      });
      toast.success("Batch completed and wastage posted.");
      setProduced("");
      setWastageReasonId("");
      reloadDetail();
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, "Could not complete the batch."));
    } finally {
      setCompleting(false);
    }
  };

  const columns = [
    {
      key: "batch_number",
      header: "Batch",
      render: (row) => <span className="font-mono text-xs">{row.batch_number}</span>,
    },
    { key: "type", header: "Type", render: (row) => label(row.type) },
    { key: "output_item_title", header: "Output", render: (row) => row.output_item_title || "-" },
    { key: "location_name", header: "Location", render: (row) => row.location_name || "-" },
    { key: "expected_quantity", header: "Expected", type: "number", render: (row) => number(row.expected_quantity) },
    { key: "produced_quantity", header: "Produced", type: "number", render: (row) => number(row.produced_quantity) },
    { key: "wastage_quantity", header: "Wastage", type: "number", render: (row) => number(row.wastage_quantity) },
    {
      key: "yield_percent",
      header: "Yield",
      type: "number",
      render: (row) => (row.yield_percent === null || row.yield_percent === undefined ? "-" : number(row.yield_percent, "%")),
    },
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
        <GhostButton type="button" onClick={() => setDetailId(row.id)}>
          <IconEye size={16} stroke={iconStroke} /> View
        </GhostButton>
      ),
    },
  ];

  return (
    <Page>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-2xl text-restro-text">Production</h3>
          <p className="text-sm text-gray-500">
            Turn inputs into outputs, track yield and post production wastage.
          </p>
        </div>
        <GhostButton type="button" onClick={() => mutate()}>
          <IconRefresh size={16} stroke={iconStroke} /> Refresh
        </GhostButton>
      </div>

      {variance ? (
        <div className="mb-6 grid gap-3 sm:grid-cols-4">
          <StatTile label="Completed batches" value={variance.summary?.batch_count ?? 0} />
          <StatTile
            label="Overall yield"
            value={`${variance.summary?.overall_yield_percent ?? 0}%`}
            tone="good"
          />
          <StatTile
            label="Total wastage"
            value={number(variance.summary?.total_wastage_quantity)}
            tone="warn"
          />
          <StatTile
            label="Wastage cost"
            value={number(variance.summary?.total_wastage_cost)}
            tone="bad"
          />
        </div>
      ) : null}

      <Card title="New production batch" subtitle="Plan the inputs and the expected output of this run.">
        <form onSubmit={onCreate} className="space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            <Field label="Batch type">
              <select className={inputClass} value={type} onChange={(event) => setType(event.target.value)}>
                <option value="produce">Produce</option>
                <option value="move">Move / repack</option>
              </select>
            </Field>
            <Field label="Location">
              <select
                className={inputClass}
                value={locationId}
                onChange={(event) => setLocationId(event.target.value)}
              >
                <option value="">Select location</option>
                {locations.map((location) => (
                  <option key={location.id} value={location.id}>
                    {location.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Notes">
              <input className={inputClass} value={notes} onChange={(event) => setNotes(event.target.value)} />
            </Field>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <p className="text-sm font-medium text-restro-text">Input items</p>
              <GhostButton
                type="button"
                onClick={() => setInputs((current) => [...current, { inventory_item_id: "", quantity: "" }])}
              >
                <IconPlus size={16} stroke={iconStroke} /> Add input
              </GhostButton>
            </div>
            <div className="space-y-2">
              {inputs.map((line, index) => (
                <div key={index} className="grid gap-2 md:grid-cols-[1fr_180px_110px]">
                  <select
                    className={inputClass}
                    value={line.inventory_item_id}
                    onChange={setInput(index, "inventory_item_id")}
                  >
                    <option value="">Select input item</option>
                    {items.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.title} ({item.unit})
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
                    onChange={setInput(index, "quantity")}
                  />
                  <GhostButton
                    type="button"
                    disabled={inputs.length === 1}
                    onClick={() => setInputs((current) => current.filter((_, i) => i !== index))}
                  >
                    <IconTrash size={16} stroke={iconStroke} /> Remove
                  </GhostButton>
                </div>
              ))}
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-4">
            <Field label="Output item">
              <select
                className={inputClass}
                value={outputItemId}
                onChange={(event) => setOutputItemId(event.target.value)}
              >
                <option value="">Select output item</option>
                {items.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title} ({item.unit})
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Expected yield %" hint="Fills the expected output from the total input.">
              <input
                className={inputClass}
                type="number"
                min="0"
                step="0.01"
                value={yieldPercent}
                onChange={onYieldChange}
              />
            </Field>
            <Field label="Expected output quantity">
              <input
                className={inputClass}
                type="number"
                min="0"
                step="0.0001"
                value={outputQuantity}
                onChange={(event) => setOutputQuantity(event.target.value)}
              />
            </Field>
            <div className="flex items-end">
              <div className="rounded-xl border border-restro-border-green px-3 py-2 text-sm text-restro-text">
                Planned yield: <span className="font-semibold">{plannedYield}%</span>
              </div>
            </div>
          </div>

          <div className="flex justify-end">
            <PrimaryButton type="submit" disabled={saving}>
              {saving ? "Creating..." : "Create batch"}
            </PrimaryButton>
          </div>
        </form>
      </Card>

      <Card title="Production history">
        <DataTable
          columns={columns}
          rows={batches}
          rowKey="id"
          loading={isLoading}
          error={error}
          onRetry={() => mutate()}
          emptyTitle="No production batches yet"
          emptyDescription="Create a batch to start tracking yield."
          searchable={false}
          pageSize={25}
        />
      </Card>

      <Modal
        open={Boolean(detailId)}
        onClose={() => setDetailId(null)}
        title={detail ? `Batch ${detail.batch_number}` : "Production batch"}
        width="max-w-3xl"
        footer={
          <GhostButton type="button" onClick={() => setDetailId(null)}>
            Close
          </GhostButton>
        }
      >
        {detailLoading ? <LoadingState label="Loading batch..." /> : null}
        {detailError ? (
          <ErrorState label="Could not load the batch" onRetry={() => reloadDetail()} />
        ) : null}
        {!detailLoading && !detailError && detail ? (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-4">
              <StatTile label="Expected" value={number(detail.expected_quantity)} />
              <StatTile label="Produced" value={number(detail.produced_quantity)} tone="good" />
              <StatTile label="Wastage" value={number(detail.wastage_quantity)} tone="warn" />
              <StatTile
                label="Yield"
                value={detail.yield_percent === null || detail.yield_percent === undefined ? "-" : `${detail.yield_percent}%`}
                tone="good"
              />
            </div>

            <div className="grid gap-2 text-sm sm:grid-cols-2">
              <p>
                <span className="text-gray-500">Type:</span> {label(detail.type)}
              </p>
              <p>
                <span className="text-gray-500">Status:</span>{" "}
                <StatusPill status={detail.status} label={label(detail.status)} />
              </p>
              <p>
                <span className="text-gray-500">Location:</span> {detail.location_name || "-"}
              </p>
              <p>
                <span className="text-gray-500">Output item:</span> {detail.output_item_title || "-"}
              </p>
              <p>
                <span className="text-gray-500">Ingredient cost:</span> {number(detail.ingredient_cost)}
              </p>
              <p>
                <span className="text-gray-500">Posted wastage cost:</span>{" "}
                {number(Number(detail.wastage_quantity) * Number(detail.unit_cost))}
              </p>
            </div>

            <div className="overflow-x-auto">
              <table className="table table-sm w-full">
                <thead>
                  <tr>
                    <th>Role</th>
                    <th>Item</th>
                    <th>Quantity</th>
                    <th>Unit cost</th>
                  </tr>
                </thead>
                <tbody>
                  {(detail.items || []).map((line) => (
                    <tr key={line.id}>
                      <td>{label(line.role)}</td>
                      <td>{line.item_title}</td>
                      <td>{number(line.quantity, ` ${line.item_unit || ""}`)}</td>
                      <td>{number(line.unit_cost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {["draft", "in_progress"].includes(detail.status) ? (
              <div className="rounded-xl border border-restro-border-green p-3">
                <p className="mb-2 text-sm font-medium text-restro-text">Complete this batch</p>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Actual produced quantity">
                    <input
                      className={inputClass}
                      type="number"
                      min="0"
                      step="0.0001"
                      value={produced}
                      onChange={(event) => setProduced(event.target.value)}
                    />
                  </Field>
                  <Field label="Wastage reason">
                    <select
                      className={inputClass}
                      value={wastageReasonId}
                      onChange={(event) => setWastageReasonId(event.target.value)}
                    >
                      <option value="">Optional</option>
                      {(reasons || []).map((reason) => (
                        <option key={reason.id} value={reason.id}>
                          {reason.name || reason.reason}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <div className="flex items-end">
                    <PrimaryButton type="button" disabled={completing} onClick={onComplete}>
                      {completing ? "Completing..." : "Complete batch"}
                    </PrimaryButton>
                  </div>
                </div>
              </div>
            ) : null}

            {!detailLoading && !detailError && (detail.items || []).length === 0 ? (
              <EmptyState label="No lines on this batch" />
            ) : null}
          </div>
        ) : null}
      </Modal>
    </Page>
  );
}
