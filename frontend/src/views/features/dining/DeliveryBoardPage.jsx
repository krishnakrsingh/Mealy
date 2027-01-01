/**
 * Delivery board — the live board of the deliveries.
 */

import SectionTabs from "../../../components/ui/SectionTabs";
import { HUB_TABS } from "../../../config/hubTabs";
import React, { useState } from "react";
import Page from "../../../components/Page";
import { IconRefresh } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import toast from "react-hot-toast";
import { useDiningTranslation } from "../../../i18n/features/dining";
import {
  assignDeliveryCourier,
  updateDeliveryStatus,
  useCouriers,
  useDeliveryOrders,
} from "./api";
import { StateBlock, StatusBadge } from "./ui";

const COLUMNS = [
  "pending",
  "accepted",
  "rider_assigned",
  "on_the_way",
  "delivered",
  "failed",
  "cancelled",
];

const NEXT_STATUS = {
  pending: "accepted",
  accepted: "rider_assigned",
  rider_assigned: "on_the_way",
  on_the_way: "delivered",
};

export default function DeliveryBoardPage() {
  const { t } = useDiningTranslation();
  const { data: orders, error, isLoading, mutate } = useDeliveryOrders();
  const { data: couriers } = useCouriers({ onlyAvailable: "true" });

  const [busyId, setBusyId] = useState(null);

  const change = async (order, status) => {
    setBusyId(order.id);
    try {
      await updateDeliveryStatus(order.id, { status });
      toast.success(t("dining.delivery.status_changed"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("dining.common.error"));
    } finally {
      setBusyId(null);
    }
  };

  const assign = async (order, courierId) => {
    if (!courierId) return;
    setBusyId(order.id);
    try {
      await assignDeliveryCourier(order.id, Number(courierId));
      toast.success(t("dining.delivery.status_changed"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("dining.common.error"));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Page className="px-8 py-6">
      <SectionTabs tabs={HUB_TABS.delivery} />
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-mealy-text">{t("dining.delivery.title")}</h3>
          <p className="text-sm text-mealy-gray mt-1">{t("dining.delivery.subtitle")}</p>
        </div>
        <button
          onClick={() => mutate()}
          className="text-sm rounded-lg border transition active:scale-95 hover:shadow-lg px-3 py-2 flex items-center gap-1 text-mealy-text bg-mealy-gray border-mealy-border-green hover:bg-mealy-button-hover"
        >
          <IconRefresh size={18} stroke={iconStroke} /> {t("dining.common.refresh")}
        </button>
      </div>

      <StateBlock
        isLoading={isLoading}
        error={error}
        isEmpty={!isLoading && !error && orders.length === 0}
        onRetry={mutate}
        loadingText={t("dining.common.loading")}
        errorText={t("dining.delivery.load_error")}
        emptyText={t("dining.delivery.empty")}
      >
        <div className="mt-8 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {COLUMNS.map((status) => {
            const list = orders.filter((order) => order.status === status);
            if (!list.length) return null;

            return (
              <div
                key={status}
                className="px-3 py-3 border rounded-2xl text-mealy-text border-mealy-border-green bg-mealy-card-bg"
              >
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-medium">
                    {t(`dining.delivery.status_${status}`)}
                  </h4>
                  <span className="badge badge-sm">{list.length}</span>
                </div>

                <div className="mt-3 space-y-2">
                  {list.map((order) => (
                    <div
                      key={order.id}
                      className="px-3 py-2 border rounded-xl border-mealy-border-green"
                    >
                      <p className="text-sm font-medium">{order.customer_name}</p>
                      <p className="text-xs text-mealy-gray">
                        {order.customer_phone}
                      </p>
                      <p className="text-xs text-mealy-gray mt-1">
                        {[order.address_line1, order.city, order.pincode]
                          .filter(Boolean)
                          .join(", ") || "—"}
                      </p>
                      <p className="text-xs text-mealy-gray mt-1">
                        {t("dining.delivery.fee")}: {order.delivery_fee}
                      </p>

                      <div className="mt-2 flex flex-wrap items-center gap-1">
                        {NEXT_STATUS[order.status] ? (
                          <button
                            disabled={busyId === order.id}
                            onClick={() => change(order, NEXT_STATUS[order.status])}
                            className="px-2 h-7 rounded-full text-[11px] text-white bg-mealy-green border border-mealy-border-green disabled:opacity-40"
                          >
                            {t(`dining.delivery.status_${NEXT_STATUS[order.status]}`)}
                          </button>
                        ) : null}

                        <select
                          className="select select-bordered select-xs bg-transparent"
                          value={order.courier_id || ""}
                          onChange={(e) => assign(order, e.target.value)}
                        >
                          <option value="">{t("dining.delivery.assign")}</option>
                          {couriers.map((courier) => (
                            <option key={courier.id} value={courier.id}>
                              {courier.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="mt-1">
                        <StatusBadge status={order.status} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </StateBlock>
    </Page>
  );
}
