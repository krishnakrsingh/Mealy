import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-hot-toast";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import Page from "../../../components/Page";
import "../../../i18n/features/inventory";
import {
  errorMessage,
  transfersApi,
  useInventoryItemsProcurement,
  useLocations,
  useStockTransfers,
} from "./api";
import {
  Card,
  DangerButton,
  EmptyState,
  ErrorState,
  Field,
  GhostButton,
  LoadingState,
  PrimaryButton,
  StatusPill,
  inputClass,
} from "./ui";

const EMPTY_LINE = { inventory_item_id: "", quantity: 1 };

export default function StockTransfersPage() {
  const { t } = useTranslation("inventory");

  const [fromLocationId, setFromLocationId] = useState("");
  const [toLocationId, setToLocationId] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState([{ ...EMPTY_LINE }]);
  const [saving, setSaving] = useState(false);

  const { data: transfers, error, isLoading, mutate } = useStockTransfers();
  const { data: locations } = useLocations();
  const { data: items } = useInventoryItemsProcurement({ perPage: 200 });

  useEffect(() => {
    if (!fromLocationId && locations?.length) {
      const preferred = locations.find((l) => l.is_default) || locations[0];
      if (preferred) setFromLocationId(String(preferred.id));
    }
  }, [locations, fromLocationId]);

  const setLine = (index, key) => (event) => {
    const value = event?.target?.value;
    setLines((current) =>
      current.map((line, i) => (i === index ? { ...line, [key]: value } : line))
    );
  };

  const addLine = () => setLines((current) => [...current, { ...EMPTY_LINE }]);
  const removeLine = (index) =>
    setLines((current) => current.filter((_, i) => i !== index));

  const onSubmit = async (event) => {
    event.preventDefault();
    if (!fromLocationId || !toLocationId) {
      toast.error(t("common.required"));
      return;
    }
    if (fromLocationId === toLocationId) {
      toast.error(t("common.error"));
      return;
    }
    const payloadLines = lines
      .filter((line) => line.inventory_item_id && Number(line.quantity) > 0)
      .map((line) => ({
        inventory_item_id: Number(line.inventory_item_id),
        quantity: Number(line.quantity),
      }));

    if (!payloadLines.length) {
      toast.error(t("common.required"));
      return;
    }

    setSaving(true);
    try {
      await transfersApi.create({
        from_location_id: Number(fromLocationId),
        to_location_id: Number(toLocationId),
        notes: notes || null,
        items: payloadLines,
      });
      toast.success(t("transfers.created"));
      setLines([{ ...EMPTY_LINE }]);
      setNotes("");
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setSaving(false);
    }
  };

  const run = async (id, action, successKey) => {
    try {
      await action(id);
      toast.success(t(successKey));
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  if (isLoading) return <Page><LoadingState label={t("common.loading")} /></Page>;
  if (error) {
    return (
      <Page>
        <ErrorState
          label={t("transfers.load_error")}
          onRetry={() => mutate()}
          retryLabel={t("common.retry")}
        />
      </Page>
    );
  }

  return (
    <Page>
      <div className="mb-6">
        <h3 className="text-2xl text-restro-text">{t("transfers.title")}</h3>
        <p className="text-sm text-gray-500">{t("transfers.subtitle")}</p>
      </div>

      <Card title={t("transfers.new_transfer")}>
        <form onSubmit={onSubmit} className="grid gap-4">
          <div className="grid gap-4 md:grid-cols-3">
            <Field label={t("transfers.from")}>
              <select
                className={inputClass}
                value={fromLocationId}
                onChange={(event) => setFromLocationId(event.target.value)}
              >
                <option value="">{t("common.select")}</option>
                {locations.map((location) => (
                  <option key={location.id} value={location.id}>
                    {location.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("transfers.to")}>
              <select
                className={inputClass}
                value={toLocationId}
                onChange={(event) => setToLocationId(event.target.value)}
              >
                <option value="">{t("common.select")}</option>
                {locations.map((location) => (
                  <option key={location.id} value={location.id}>
                    {location.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("common.notes")}>
              <input className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </Field>
          </div>

          <div className="overflow-x-auto">
            <table className="table table-sm w-full">
              <thead>
                <tr>
                  <th>{t("purchase_orders.item")}</th>
                  <th>{t("common.quantity")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {lines.map((line, index) => (
                  <tr key={index}>
                    <td>
                      <select
                        className={inputClass}
                        value={line.inventory_item_id}
                        onChange={setLine(index, "inventory_item_id")}
                      >
                        <option value="">{t("common.select")}</option>
                        {items.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.title} ({item.unit})
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input
                        className={inputClass}
                        type="number"
                        min="0"
                        step="0.0001"
                        value={line.quantity}
                        onChange={setLine(index, "quantity")}
                      />
                    </td>
                    <td>
                      {lines.length > 1 ? (
                        <DangerButton type="button" onClick={() => removeLine(index)}>
                          <IconTrash size={16} />
                        </DangerButton>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <GhostButton type="button" onClick={addLine}>
              <IconPlus size={16} /> {t("common.add")}
            </GhostButton>
            <PrimaryButton type="submit" disabled={saving}>
              {saving ? t("common.loading") : t("common.save")}
            </PrimaryButton>
          </div>
        </form>
      </Card>

      <Card>
        {transfers.length === 0 ? (
          <EmptyState label={t("transfers.empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm table-zebra w-full">
              <thead>
                <tr>
                  <th>#</th>
                  <th>{t("transfers.from")}</th>
                  <th>{t("transfers.to")}</th>
                  <th>{t("common.quantity")}</th>
                  <th>{t("common.status")}</th>
                  <th>{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {transfers.map((transfer) => (
                  <tr key={transfer.id}>
                    <td>{transfer.transfer_number || `#${transfer.id}`}</td>
                    <td>{transfer.from_location_name || "-"}</td>
                    <td>{transfer.to_location_name || "-"}</td>
                    <td>{transfer.total_quantity}</td>
                    <td>
                      <StatusPill
                        status={transfer.status}
                        label={transfer.status ? t(`transfers.status_${transfer.status}`) : "—"}
                      />
                    </td>
                    <td className="flex gap-2">
                      {transfer.status === "draft" ? (
                        <GhostButton
                          type="button"
                          onClick={() =>
                            run(transfer.id, transfersApi.dispatch, "transfers.dispatched")
                          }
                        >
                          {t("transfers.dispatch")}
                        </GhostButton>
                      ) : null}
                      {transfer.status === "in_transit" ? (
                        <GhostButton
                          type="button"
                          onClick={() =>
                            run(transfer.id, transfersApi.complete, "transfers.completed")
                          }
                        >
                          {t("transfers.complete")}
                        </GhostButton>
                      ) : null}
                      {["draft", "in_transit"].includes(transfer.status) ? (
                        <DangerButton
                          type="button"
                          onClick={() =>
                            run(transfer.id, transfersApi.cancel, "transfers.cancelled")
                          }
                        >
                          {t("transfers.cancel")}
                        </DangerButton>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </Page>
  );
}
