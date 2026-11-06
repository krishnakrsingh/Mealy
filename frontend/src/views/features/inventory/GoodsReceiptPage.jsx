import React, { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "react-hot-toast";
import Page from "../../../components/Page";
import "../../../i18n/features/inventory";
import {
  errorMessage,
  purchaseApi,
  useInventoryItemsProcurement,
  useLocations,
  usePurchaseOrder,
} from "./api";
import {
  Card,
  EmptyState,
  ErrorState,
  Field,
  GhostButton,
  LoadingState,
  PrimaryButton,
  inputClass,
} from "./ui";

const EMPTY_LINE = {
  purchase_order_item_id: "",
  quantity: "",
  unit_price: "",
  tax_rate: 0,
  batch_code: "",
  expires_at: "",
};

export default function GoodsReceiptPage() {
  const { t } = useTranslation("inventory");
  const { id } = useParams();
  const navigate = useNavigate();

  const { data: order, error, isLoading, mutate } = usePurchaseOrder(id);
  const { data: locations } = useLocations();
  const { data: items } = useInventoryItemsProcurement({ perPage: 200 });

  const [lines, setLines] = useState([{ ...EMPTY_LINE }]);
  const [locationId, setLocationId] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceDate, setInvoiceDate] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!order) return;
    const outstanding = (order.items || []).filter(
      (item) => Number(item.outstanding_quantity) > 0
    );
    if (outstanding.length) {
      setLines(
        outstanding.map((item) => ({
          purchase_order_item_id: item.id,
          quantity: item.outstanding_quantity,
          unit_price: item.unit_price,
          tax_rate: item.tax_rate,
          batch_code: "",
          expires_at: "",
        }))
      );
    }
  }, [order]);

  useEffect(() => {
    if (!locationId && locations?.length) {
      const preferred =
        locations.find((location) => location.is_default) || locations[0];
      if (preferred) setLocationId(String(preferred.id));
    }
  }, [locations, locationId]);

  const orderItemsById = useMemo(() => {
    const map = new Map();
    (order?.items || []).forEach((item) => map.set(Number(item.id), item));
    return map;
  }, [order]);

  const setLine = (index, key) => (event) => {
    const value = event?.target?.value;
    setLines((current) =>
      current.map((line, i) => {
        if (i !== index) return line;
        const next = { ...line, [key]: value };
        if (key === "purchase_order_item_id" && value) {
          const source = orderItemsById.get(Number(value));
          if (source) {
            next.unit_price = source.unit_price;
            next.tax_rate = source.tax_rate;
            next.quantity = source.outstanding_quantity;
          }
        }
        return next;
      })
    );
  };

  const addLine = () => setLines((current) => [...current, { ...EMPTY_LINE }]);
  const removeLine = (index) =>
    setLines((current) => current.filter((_, i) => i !== index));

  const onSubmit = async (event) => {
    event.preventDefault();
    if (!locationId) {
      toast.error(t("goods_receipt.no_location"));
      return;
    }
    const payloadLines = lines
      .filter((line) => line.purchase_order_item_id && Number(line.quantity) > 0)
      .map((line) => ({
        purchase_order_item_id: Number(line.purchase_order_item_id),
        inventory_item_id:
          orderItemsById.get(Number(line.purchase_order_item_id))?.inventory_item_id ?? null,
        quantity: Number(line.quantity),
        unit_price: Number(line.unit_price) || 0,
        tax_rate: Number(line.tax_rate) || 0,
        batch_code: line.batch_code || null,
        expires_at: line.expires_at || null,
        location_id: Number(locationId),
      }));

    if (!payloadLines.length) {
      toast.error(t("common.required"));
      return;
    }

    setSaving(true);
    try {
      await purchaseApi.receive(id, {
        items: payloadLines,
        location_id: Number(locationId),
        invoice_number: invoiceNumber || null,
        invoice_date: invoiceDate || null,
        notes: notes || null,
      });
      toast.success(t("goods_receipt.posted"));
      navigate(`/dashboard/inventory/purchase-orders/${id}`);
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setSaving(false);
    }
  };

  if (isLoading) return <Page><LoadingState label={t("common.loading")} /></Page>;
  if (error) {
    return (
      <Page>
        <ErrorState
          label={t("common.error_loading")}
          onRetry={() => mutate()}
          retryLabel={t("common.retry")}
        />
      </Page>
    );
  }
  if (!order) {
    return (
      <Page>
        <EmptyState label={t("goods_receipt.no_order")} />
      </Page>
    );
  }

  const receivable = (order.items || []).filter(
    (item) => Number(item.outstanding_quantity) > 0
  );

  return (
    <Page>
      <div className="mb-6">
        <h3 className="text-2xl text-restro-text">{t("goods_receipt.title")}</h3>
        <p className="text-sm text-gray-500">
          {t("goods_receipt.subtitle")} — {order.po_number || `#${order.id}`}
        </p>
      </div>

      <Card>
        <div className="grid gap-4 md:grid-cols-3">
          <Field label={t("goods_receipt.location")}>
            <select
              className={inputClass}
              value={locationId}
              onChange={(event) => setLocationId(event.target.value)}
            >
              <option value="">{t("common.select")}</option>
              {locations.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("goods_receipt.invoice_number")}>
            <input
              className={inputClass}
              value={invoiceNumber}
              onChange={(event) => setInvoiceNumber(event.target.value)}
            />
          </Field>
          <Field label={t("goods_receipt.invoice_date")}>
            <input
              className={inputClass}
              type="date"
              value={invoiceDate}
              onChange={(event) => setInvoiceDate(event.target.value)}
            />
          </Field>
        </div>
      </Card>

      <Card>
        {receivable.length === 0 ? (
          <EmptyState label={t("purchase_orders.empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm w-full">
              <thead>
                <tr>
                  <th>{t("purchase_orders.item")}</th>
                  <th>{t("goods_receipt.received_quantity")}</th>
                  <th>{t("goods_receipt.po_price")}</th>
                  <th>{t("goods_receipt.actual_price")}</th>
                  <th>{t("goods_receipt.batch_code")}</th>
                  <th>{t("goods_receipt.expiry_date")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {lines.map((line, index) => {
                  const source = orderItemsById.get(Number(line.purchase_order_item_id));
                  const poPrice = Number(source?.unit_price) || 0;
                  const actualPrice = Number(line.unit_price) || 0;
                  const variance = Math.round((actualPrice - poPrice) * 10000) / 10000;
                  return (
                    <tr key={index}>
                      <td>
                        <select
                          className={inputClass}
                          value={line.purchase_order_item_id}
                          onChange={setLine(index, "purchase_order_item_id")}
                        >
                          <option value="">{t("common.select")}</option>
                          {receivable.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.title} ({item.outstanding_quantity} {item.unit})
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
                      <td className="text-sm text-gray-500">{poPrice || "-"}</td>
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
                          value={line.batch_code}
                          onChange={setLine(index, "batch_code")}
                        />
                      </td>
                      <td>
                        <input
                          className={inputClass}
                          type="date"
                          value={line.expires_at}
                          onChange={setLine(index, "expires_at")}
                        />
                      </td>
                      <td className="text-sm">
                        {variance !== 0 ? (
                          <span className={variance > 0 ? "text-red-500" : "text-green-600"}>
                            {variance > 0 ? "+" : ""}
                            {variance}
                          </span>
                        ) : (
                          "-"
                        )}
                        {lines.length > 1 ? (
                          <GhostButton
                            type="button"
                            className="ml-2 px-2 py-0"
                            onClick={() => removeLine(index)}
                          >
                            &times;
                          </GhostButton>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <GhostButton type="button" onClick={addLine}>
            {t("common.add")}
          </GhostButton>
          <Field label={t("common.notes")}>
            <input className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
        </div>
      </Card>

      <div className="flex gap-2">
        <PrimaryButton type="button" disabled={saving} onClick={onSubmit}>
          {saving ? t("common.loading") : t("goods_receipt.submit")}
        </PrimaryButton>
        <GhostButton type="button" onClick={() => navigate(`/dashboard/inventory/purchase-orders/${id}`)}>
          {t("common.cancel")}
        </GhostButton>
      </div>
    </Page>
  );
}
