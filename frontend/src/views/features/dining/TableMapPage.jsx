/**
import SectionTabs from "../../../components/ui/SectionTabs";
import { HUB_TABS } from "../../../config/hubTabs";
 * Table map — the live state of every table, grouped by floor.
 */

import React, { useMemo, useState } from "react";
import Page from "../../../components/Page";
import { IconRefresh, IconUsers } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import toast from "react-hot-toast";
import { useDiningTranslation } from "../../../i18n/features/dining";
import {
  assignWaiter,
  recomputeTableStatuses,
  setTableStatus,
  useFloors,
  useTables,
} from "./api";
import { Modal, StateBlock, StatusBadge } from "./ui";

const STATUSES = [
  "available",
  "ordering",
  "preparing",
  "ready",
  "billing",
  "cleaning",
  "reserved",
  "unavailable",
];

export default function TableMapPage() {
  const { t } = useDiningTranslation();
  const [floorId, setFloorId] = useState("");
  const { data: floors } = useFloors();
  const { data: tables, error, isLoading, mutate } = useTables(
    floorId ? { floorId } : {}
  );

  const [modal, setModal] = useState(null);
  const [busy, setBusy] = useState(false);

  const grouped = useMemo(() => {
    const map = new Map();
    for (const table of tables) {
      const key = table.floor_id ?? 0;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(table);
    }
    return [...map.entries()];
  }, [tables]);

  const changeStatus = async (table, status) => {
    try {
      await setTableStatus(table.id, status);
      toast.success(t("dining.tables.status_changed"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("dining.common.error"));
    }
  };

  const saveWaiter = async () => {
    setBusy(true);
    try {
      await assignWaiter(modal.table.id, modal.waiter);
      toast.dismiss();
      toast.success(t("dining.tables.waiter_assigned"));
      await mutate();
      setModal(null);
    } catch (err) {
      console.error(err);
      toast.dismiss();
      toast.error(err?.response?.data?.message || t("dining.common.error"));
    } finally {
      setBusy(false);
    }
  };

  const recompute = async () => {
    try {
      toast.loading(t("dining.common.loading"));
      await recomputeTableStatuses();
      toast.dismiss();
      await mutate();
    } catch (err) {
      console.error(err);
      toast.dismiss();
      toast.error(err?.response?.data?.message || t("dining.common.error"));
    }
  };

  return (
    <Page className="px-8 py-6">
      <SectionTabs tabs={HUB_TABS.tables} />
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-mealy-text">
            {t("dining.table_map.title")}
          </h3>
          <p className="text-sm text-mealy-gray mt-1">{t("dining.table_map.subtitle")}</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            className="select select-bordered select-sm bg-transparent"
            value={floorId}
            onChange={(e) => setFloorId(e.target.value)}
          >
            <option value="">{t("dining.common.all")}</option>
            {floors.map((floor) => (
              <option key={floor.id} value={floor.id}>
                {floor.name}
              </option>
            ))}
          </select>

          <button
            onClick={recompute}
            className="text-sm rounded-lg border transition active:scale-95 hover:shadow-lg px-3 py-2 flex items-center gap-1 text-mealy-text bg-mealy-gray border-mealy-border-green hover:bg-mealy-button-hover"
          >
            <IconRefresh size={18} stroke={iconStroke} /> {t("dining.table_map.recompute")}
          </button>
        </div>
      </div>

      <StateBlock
        isLoading={isLoading}
        error={error}
        isEmpty={!isLoading && !error && tables.length === 0}
        onRetry={mutate}
        loadingText={t("dining.common.loading")}
        errorText={t("dining.table_map.load_error")}
        emptyText={t("dining.table_map.empty")}
      >
        <div className="mt-8 space-y-8">
          {grouped.map(([key, list]) => {
            const floor = floors.find((entry) => Number(entry.id) === Number(key));
            return (
              <div key={key}>
                <h4 className="text-lg text-mealy-text mb-3">
                  {floor ? floor.name : t("dining.common.none")}
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-3">
                  {list.map((table) => (
                    <div
                      key={table.id}
                      className="px-4 py-3 border rounded-2xl text-mealy-text border-mealy-border-green bg-mealy-card-bg"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-medium">{table.table_title}</p>
                        <StatusBadge
                          status={table.status}
                          label={table.status ? t(`dining.tables.status_${table.status}`) : "—"}
                        />
                      </div>

                      <p className="text-xs text-mealy-gray mt-1">
                        {t("dining.common.capacity")}: {table.seating_capacity ?? "—"}
                        {table.section ? ` · ${table.section}` : ""}
                      </p>
                      <p className="text-xs text-mealy-gray mt-1 flex items-center gap-1">
                        <IconUsers size={14} stroke={iconStroke} />
                        {table.assigned_waiter || t("dining.common.none")}
                      </p>

                      <div className="mt-3 flex flex-wrap gap-1">
                        <select
                          className="select select-bordered select-xs bg-transparent"
                          value={table.status}
                          onChange={(e) => changeStatus(table, e.target.value)}
                        >
                          {STATUSES.map((status) => (
                            <option key={status} value={status}>
                              {t(`dining.tables.status_${status}`)}
                            </option>
                          ))}
                        </select>

                        <button
                          onClick={() =>
                            setModal({ table, waiter: table.assigned_waiter || "" })
                          }
                          className="text-xs rounded-lg border px-2 py-1 text-mealy-text border-mealy-border-green hover:bg-mealy-button-hover"
                        >
                          {t("dining.common.waiter")}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </StateBlock>

      <Modal
        open={Boolean(modal)}
        title={t("dining.common.waiter")}
        onClose={() => setModal(null)}
        footer={
          <>
            <button
              type="button"
              onClick={() => setModal(null)}
              className="rounded-xl transition active:scale-95 border px-4 py-3 text-mealy-text border-mealy-border-green bg-mealy-card-bg hover:bg-mealy-button-hover"
            >
              {t("dining.common.cancel")}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={saveWaiter}
              className="rounded-xl transition active:scale-95 hover:shadow-lg px-4 py-3 text-white ml-3 border border-mealy-border-green bg-mealy-green hover:bg-mealy-green-button-hover"
            >
              {t("dining.common.save")}
            </button>
          </>
        }
      >
        <label className="mb-1 block text-gray-500 text-sm" htmlFor="table-waiter">
          {t("dining.common.waiter")}
        </label>
        <input
          id="table-waiter"
          type="text"
          className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
          value={modal?.waiter || ""}
          onChange={(e) => setModal({ ...modal, waiter: e.target.value })}
        />
      </Modal>
    </Page>
  );
}
