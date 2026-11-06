import React, { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "react-hot-toast";
import Page from "../../../components/Page";
import "../../../i18n/features/inventory";
import { purchaseApi, errorMessage, usePurchaseOrder } from "./api";
import {
  Card,
  DangerButton,
  EmptyState,
  ErrorState,
  GhostButton,
  LoadingState,
  PrimaryButton,
  StatusPill,
} from "./ui";

export default function PurchaseOrderDetailPage() {
  const { t } = useTranslation("inventory");
  const { id } = useParams();
  const { data: order, error, isLoading, mutate } = usePurchaseOrder(id);
  const [busy, setBusy] = useState(false);

  const run = async (action, successKey) => {
    setBusy(true);
    try {
      await action();
      toast.success(t(successKey));
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusy(false);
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
        <EmptyState label={t("purchase_orders.empty")} />
      </Page>
    );
  }

  const status = order.status;

  return (
    <Page>
      <div className="breadcrumbs text-sm mb-1">
        <ul>
          <li>
            <Link to="/dashboard/inventory/purchase-orders">{t("purchase_orders.title")}</Link>
          </li>
          <li>{order.po_number || `#${order.id}`}</li>
        </ul>
      </div>

      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-2xl text-restro-text">
            {order.po_number || `#${order.id}`}
          </h3>
          <p className="text-sm text-gray-500">{order.supplier_name || "-"}</p>
        </div>
        <StatusPill status={status} label={t(`purchase_orders.status_${status}`)} />
      </div>

      <Card>
        <div className="grid gap-4 md:grid-cols-4">
          <div>
            <p className="text-xs uppercase tracking-wide text-gray-500">{t("purchase_orders.supplier")}</p>
            <p className="text-sm">{order.supplier_name || "-"}</p>
          </div>
          <div>
            <p className="text-xs uppercase tracking-wide text-gray-500">{t("purchase_orders.order_date")}</p>
            <p className="text-sm">{order.order_date ? String(order.order_date).slice(0, 10) : "-"}</p>
          </div>
          <div>
            <p className="text-xs uppercase tracking-wide text-gray-500">{t("purchase_orders.sub_total")}</p>
            <p className="text-sm">{order.sub_total_formatted ?? "-"}</p>
          </div>
          <div>
            <p className="text-xs uppercase tracking-wide text-gray-500">{t("purchase_orders.total_amount")}</p>
            <p className="text-sm font-semibold">{order.total_amount_formatted ?? "-"}</p>
          </div>
        </div>
      </Card>

      <Card title={t("purchase_orders.items")}>
        {(order.items || []).length === 0 ? (
          <EmptyState label={t("purchase_orders.empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm w-full">
              <thead>
                <tr>
                  <th>{t("purchase_orders.item")}</th>
                  <th>{t("common.quantity")}</th>
                  <th>{t("purchase_orders.received")}</th>
                  <th>{t("purchase_orders.outstanding")}</th>
                  <th>{t("purchase_orders.unit_price")}</th>
                  <th>{t("purchase_orders.line_total")}</th>
                </tr>
              </thead>
              <tbody>
                {order.items.map((item) => (
                  <tr key={item.id}>
                    <td>{item.title}</td>
                    <td>{item.quantity}</td>
                    <td>{item.received_quantity}</td>
                    <td>{item.outstanding_quantity}</td>
                    <td>{item.unit_price_formatted}</td>
                    <td>{item.line_total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title={t("goods_receipt.title")}>
        {(order.receipts || []).length === 0 ? (
          <EmptyState label={t("purchase_orders.empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm w-full">
              <thead>
                <tr>
                  <th>{t("goods_receipt.title")}</th>
                  <th>{t("goods_receipt.invoice_number")}</th>
                  <th>{t("common.date")}</th>
                  <th>{t("purchase_orders.total_amount")}</th>
                </tr>
              </thead>
              <tbody>
                {order.receipts.map((receipt) => (
                  <tr key={receipt.id}>
                    <td>{receipt.grn_number || `#${receipt.id}`}</td>
                    <td>{receipt.invoice_number || "-"}</td>
                    <td>{receipt.received_at ? String(receipt.received_at).slice(0, 10) : "-"}</td>
                    <td>{receipt.total_amount_formatted ?? "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title={t("common.actions")}>
        <div className="flex flex-wrap gap-2">
          {status === "draft" ? (
            <PrimaryButton
              type="button"
              disabled={busy}
              onClick={() => run(() => purchaseApi.submit(order.id), "purchase_orders.created")}
            >
              {t("purchase_orders.submit")}
            </PrimaryButton>
          ) : null}
          {status === "pending_approval" ? (
            <>
              <PrimaryButton
                type="button"
                disabled={busy}
                onClick={() => run(() => purchaseApi.approve(order.id), "purchase_orders.updated")}
              >
                {t("purchase_orders.approve")}
              </PrimaryButton>
              <GhostButton
                type="button"
                disabled={busy}
                onClick={() => run(() => purchaseApi.reject(order.id, ""), "purchase_orders.updated")}
              >
                {t("purchase_orders.reject")}
              </GhostButton>
            </>
          ) : null}
          {status === "approved" ? (
            <PrimaryButton
              type="button"
              disabled={busy}
              onClick={() => run(() => purchaseApi.markOrdered(order.id), "purchase_orders.updated")}
            >
              {t("purchase_orders.mark_ordered")}
            </PrimaryButton>
          ) : null}
          {status === "ordered" || status === "partially_received" ? (
            <Link
              to={`/dashboard/inventory/goods-receipt/${order.id}`}
              className="rounded-xl border border-restro-border-green bg-restro-green px-4 py-2 text-sm text-white transition hover:bg-restro-green-button-hover active:scale-95"
            >
              {t("purchase_orders.receive")}
            </Link>
          ) : null}
          {["ordered", "partially_received", "received"].includes(status) ? (
            <GhostButton
              type="button"
              disabled={busy}
              onClick={() =>
                run(() => purchaseApi.convertToInvoice(order.id, {}), "purchase_orders.updated")
              }
            >
              {t("purchase_orders.convert_invoice")}
            </GhostButton>
          ) : null}
          {!["received", "cancelled"].includes(status) ? (
            <DangerButton
              type="button"
              disabled={busy}
              onClick={() => run(() => purchaseApi.cancel(order.id, ""), "purchase_orders.updated")}
            >
              {t("purchase_orders.cancel")}
            </DangerButton>
          ) : null}
        </div>
      </Card>
    </Page>
  );
}
