import React, { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "react-hot-toast";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import Page from "../../../components/Page";
import "../../../i18n/features/inventory";
import { purchaseApi, errorMessage, useInventoryItemsProcurement, usePurchaseOrders, useSuppliers } from "./api";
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

const STATUSES = [
  "all",
  "draft",
  "pending_approval",
  "approved",
  "ordered",
  "partially_received",
  "received",
  "cancelled",
];

const EMPTY_LINE = { inventory_item_id: "", quantity: 1, unit_price: 0, tax_rate: 0 };

export default function PurchaseOrdersPage() {
  const { t } = useTranslation("inventory");

  const [status, setStatus] = useState("all");
  const [lines, setLines] = useState([{ ...EMPTY_LINE }]);
  const [supplierId, setSupplierId] = useState("");
  const [notes, setNotes] = useState("");
  const [expectedDate, setExpectedDate] = useState("");
  const [saving, setSaving] = useState(false);

  const { data: orders, error, isLoading, mutate } = usePurchaseOrders({ status });
  const { data: items } = useInventoryItemsProcurement({ perPage: 200 });
  const { data: suppliers } = useSuppliers({ perPage: 100 });

  const total = useMemo(
    () =>
      lines.reduce(
        (sum, line) => sum + (Number(line.quantity) || 0) * (Number(line.unit_price) || 0),
        0
      ),
    [lines]
  );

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
    const payloadLines = lines
      .filter((line) => line.inventory_item_id)
      .map((line) => ({
        inventory_item_id: Number(line.inventory_item_id),
        quantity: Number(line.quantity) || 0,
        unit_price: Number(line.unit_price) || 0,
        tax_rate: Number(line.tax_rate) || 0,
      }));

    if (!payloadLines.length) {
      toast.error(t("common.required"));
      return;
    }

    setSaving(true);
    try {
      await purchaseApi.create({
        supplier_id: supplierId ? Number(supplierId) : null,
        expected_date: expectedDate || null,
        notes: notes || null,
        items: payloadLines,
      });
      toast.success(t("purchase_orders.created"));
      setLines([{ ...EMPTY_LINE }]);
      setNotes("");
      setExpectedDate("");
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setSaving(false);
    }
  };

  const onDelete = async (id) => {
    try {
      await purchaseApi.remove(id);
      toast.success(t("purchase_orders.deleted"));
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
          label={t("purchase_orders.load_error")}
          onRetry={() => mutate()}
          retryLabel={t("common.retry")}
        />
      </Page>
    );
  }

  return (
    <Page>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-2xl text-restro-text">{t("purchase_orders.title")}</h3>
          <p className="text-sm text-gray-500">{t("purchase_orders.subtitle")}</p>
        </div>
        <select
          className={`${inputClass} md:w-56`}
          value={status}
          onChange={(event) => setStatus(event.target.value)}
        >
          {STATUSES.map((value) => (
            <option key={value} value={value}>
              {value === "all" ? t("common.all") : t(`purchase_orders.status_${value}`)}
            </option>
          ))}
        </select>
      </div>

      <Card title={t("purchase_orders.new_order")}>
        <form onSubmit={onSubmit} className="grid gap-4">
          <div className="grid gap-4 md:grid-cols-3">
            <Field label={t("purchase_orders.supplier")}>
              <select
                className={inputClass}
                value={supplierId}
                onChange={(event) => setSupplierId(event.target.value)}
              >
                <option value="">{t("common.none")}</option>
                {suppliers.map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>
                    {supplier.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("purchase_orders.expected_date")}>
              <input
                className={inputClass}
                type="date"
                value={expectedDate}
                onChange={(event) => setExpectedDate(event.target.value)}
              />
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
                  <th>{t("purchase_orders.unit_price")}</th>
                  <th>{t("purchase_orders.tax_rate")}</th>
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
                      <input
                        className={inputClass}
                        type="number"
                        min="0"
                        step="0.0001"
                        value={line.unit_price}
                        onChange={setLine(index, "unit_price")}
                      />
                    </td>
                    <td>
                      <input
                        className={inputClass}
                        type="number"
                        min="0"
                        max="100"
                        step="0.001"
                        value={line.tax_rate}
                        onChange={setLine(index, "tax_rate")}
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
            <span className="text-sm text-gray-500">
              {t("purchase_orders.sub_total")}: {total.toFixed(2)}
            </span>
          </div>

          <div className="flex gap-2">
            <PrimaryButton type="submit" disabled={saving}>
              {saving ? t("common.loading") : t("common.save")}
            </PrimaryButton>
          </div>
        </form>
      </Card>

      <Card>
        {orders.length === 0 ? (
          <EmptyState label={t("purchase_orders.empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm table-zebra w-full">
              <thead>
                <tr>
                  <th>{t("purchase_orders.po_number")}</th>
                  <th>{t("purchase_orders.supplier")}</th>
                  <th>{t("purchase_orders.status")}</th>
                  <th>{t("purchase_orders.order_date")}</th>
                  <th>{t("purchase_orders.total_amount")}</th>
                  <th>{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((order) => (
                  <tr key={order.id}>
                    <td>
                      <Link
                        to={`/dashboard/inventory/purchase-orders/${order.id}`}
                        className="font-medium text-restro-text underline-offset-2 hover:underline"
                      >
                        {order.po_number || `#${order.id}`}
                      </Link>
                    </td>
                    <td>{order.supplier_name || "-"}</td>
                    <td>
                      <StatusPill
                        status={order.status}
                        label={t(`purchase_orders.status_${order.status}`)}
                      />
                    </td>
                    <td>{order.order_date ? String(order.order_date).slice(0, 10) : "-"}</td>
                    <td>{order.total_amount_formatted ?? "-"}</td>
                    <td className="flex gap-2">
                      <Link
                        to={`/dashboard/inventory/purchase-orders/${order.id}`}
                        className="rounded-xl border border-restro-border-green bg-restro-card-bg px-3 py-1 text-sm text-restro-text hover:bg-restro-button-hover"
                      >
                        {t("common.edit")}
                      </Link>
                      {order.status === "draft" ? (
                        <DangerButton type="button" onClick={() => onDelete(order.id)}>
                          <IconTrash size={16} />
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
