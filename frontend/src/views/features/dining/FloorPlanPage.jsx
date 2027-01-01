/**
 * Floor plan — a canvas the tables can be dragged and resized on.
 */

import SectionTabs from "../../../components/ui/SectionTabs";
import { HUB_TABS } from "../../../config/hubTabs";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Page from "../../../components/Page";
import { IconDeviceFloppy, IconRefresh } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import toast from "react-hot-toast";
import { useDiningTranslation } from "../../../i18n/features/dining";
import { saveFloorLayout, useFloorLayout, useFloors } from "./api";
import { StateBlock, StatusBadge } from "./ui";

const CANVAS_WIDTH = 1000;
const CANVAS_HEIGHT = 600;
const GRID = 10;

const SHAPES = {
  rect: "rounded-lg",
  square: "rounded-lg",
  circle: "rounded-full",
  round: "rounded-full",
};

export default function FloorPlanPage() {
  const { t } = useDiningTranslation();
  const { data: floors } = useFloors();
  const [floorId, setFloorId] = useState("");
  const {
    data: layout,
    error,
    isLoading,
    mutate,
  } = useFloorLayout(floorId);

  const [tables, setTables] = useState([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);

  const dragRef = useRef(null);

  useEffect(() => {
    if (!floors.length) return;
    if (!floorId) {
      setFloorId(String(floors[0].id));
      return;
    }
    setTables([]);
    setDirty(false);
  }, [floors, floorId]);

  useEffect(() => {
    if (!layout?.tables) return;
    setTables(
      layout.tables.map((table) => ({
        ...table,
        pos_x: Number(table.pos_x || 0),
        pos_y: Number(table.pos_y || 0),
        width: Number(table.width || 100),
        height: Number(table.height || 100),
        rotation: Number(table.rotation || 0),
      }))
    );
    setDirty(false);
  }, [layout]);

  const onPointerDown = useCallback((event, table, mode) => {
    event.preventDefault();
    event.stopPropagation();

    dragRef.current = {
      mode,
      tableId: table.id,
      startX: event.clientX,
      startY: event.clientY,
      origin: {
        pos_x: table.pos_x,
        pos_y: table.pos_y,
        width: table.width,
        height: table.height,
      },
    };
  }, []);

  useEffect(() => {
    const onMove = (event) => {
      const drag = dragRef.current;
      if (!drag) return;

      const deltaX = event.clientX - drag.startX;
      const deltaY = event.clientY - drag.startY;

      setTables((current) =>
        current.map((table) => {
          if (table.id !== drag.tableId) return table;

          if (drag.mode === "move") {
            const pos_x = Math.max(
              0,
              Math.min(CANVAS_WIDTH - table.width, drag.origin.pos_x + deltaX)
            );
            const pos_y = Math.max(
              0,
              Math.min(CANVAS_HEIGHT - table.height, drag.origin.pos_y + deltaY)
            );
            return {
              ...table,
              pos_x: Math.round(pos_x / GRID) * GRID,
              pos_y: Math.round(pos_y / GRID) * GRID,
            };
          }

          const width = Math.max(40, Math.min(CANVAS_WIDTH, drag.origin.width + deltaX));
          const height = Math.max(40, Math.min(CANVAS_HEIGHT, drag.origin.height + deltaY));
          return {
            ...table,
            width: Math.round(width / GRID) * GRID,
            height: Math.round(height / GRID) * GRID,
          };
        })
      );
      setDirty(true);
    };

    const onUp = () => {
      dragRef.current = null;
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);

  const save = async () => {
    setBusy(true);
    try {
      toast.loading(t("dining.common.loading"));
      await saveFloorLayout(
        floorId,
        tables.map((table) => ({
          id: table.id,
          pos_x: table.pos_x,
          pos_y: table.pos_y,
          width: table.width,
          height: table.height,
          rotation: table.rotation,
          shape: table.shape,
          section: table.section,
        }))
      );
      toast.dismiss();
      toast.success(t("dining.tables.layout_saved"));
      setDirty(false);
      await mutate();
    } catch (err) {
      console.error(err);
      toast.dismiss();
      toast.error(err?.response?.data?.message || t("dining.common.error"));
    } finally {
      setBusy(false);
    }
  };

  const sections = useMemo(() => {
    const map = new Map();
    for (const table of tables) {
      if (!table.section) continue;
      map.set(table.section, (map.get(table.section) || 0) + 1);
    }
    return [...map.entries()];
  }, [tables]);

  return (
    <Page className="px-8 py-6">
      <SectionTabs tabs={HUB_TABS.tables} />
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-mealy-text">
            {t("dining.floor_plan.title")}
          </h3>
          <p className="text-sm text-mealy-gray mt-1">{t("dining.floor_plan.subtitle")}</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            className="select select-bordered select-sm bg-transparent"
            value={floorId}
            onChange={(e) => setFloorId(e.target.value)}
          >
            {floors.map((floor) => (
              <option key={floor.id} value={floor.id}>
                {floor.name}
              </option>
            ))}
          </select>

          <button
            onClick={save}
            disabled={!dirty || busy}
            className="text-sm rounded-lg border transition active:scale-95 hover:shadow-lg px-3 py-2 flex items-center gap-1 text-white bg-mealy-green border-mealy-border-green hover:bg-mealy-green-button-hover disabled:opacity-40"
          >
            <IconDeviceFloppy size={18} stroke={iconStroke} /> {t("dining.floor_plan.save_layout")}
          </button>

          <button
            onClick={() => mutate()}
            className="text-sm rounded-lg border transition active:scale-95 hover:shadow-lg px-3 py-2 flex items-center gap-1 text-mealy-text bg-mealy-gray border-mealy-border-green hover:bg-mealy-button-hover"
          >
            <IconRefresh size={18} stroke={iconStroke} /> {t("dining.floor_plan.reset_layout")}
          </button>
        </div>
      </div>

      <p className="text-xs text-mealy-gray mt-3">{t("dining.floor_plan.hint")}</p>

      {sections.length ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {sections.map(([section, count]) => (
            <span key={section} className="badge badge-outline badge-sm">
              {section} · {count}
            </span>
          ))}
        </div>
      ) : null}

      <StateBlock
        isLoading={isLoading}
        error={error}
        isEmpty={!isLoading && !error && tables.length === 0}
        onRetry={mutate}
        loadingText={t("dining.common.loading")}
        errorText={t("dining.floor_plan.load_error")}
        emptyText={t("dining.floor_plan.empty")}
      >
        <div
          className="mt-6 relative w-full overflow-auto border rounded-2xl border-mealy-border-green bg-mealy-card-bg"
          style={{ minHeight: 320 }}
        >
          <div
            className="relative"
            style={{
              width: CANVAS_WIDTH,
              height: CANVAS_HEIGHT,
              backgroundImage:
                "linear-gradient(rgba(148,163,184,0.15) 1px, transparent 1px), linear-gradient(90deg, rgba(148,163,184,0.15) 1px, transparent 1px)",
              backgroundSize: `${GRID * 5}px ${GRID * 5}px`,
            }}
          >
            {tables.map((table) => (
              <div
                key={table.id}
                onMouseDown={(event) => onPointerDown(event, table, "move")}
                className={`absolute flex flex-col items-center justify-center cursor-move select-none text-mealy-text border-2 border-mealy-border-green bg-mealy-bg-gray text-xs ${
                  SHAPES[table.shape] || SHAPES.rect
                }`}
                style={{
                  left: table.pos_x,
                  top: table.pos_y,
                  width: table.width,
                  height: table.height,
                  transform: `rotate(${table.rotation || 0}deg)`,
                }}
              >
                <span className="font-medium">{table.table_title}</span>
                <span className="text-[10px] text-mealy-gray">
                  {table.seating_capacity ?? "—"}
                </span>
                <span className="mt-1">
                  <StatusBadge status={table.status} />
                </span>

                <span
                  onMouseDown={(event) => onPointerDown(event, table, "resize")}
                  className="absolute -bottom-1 -right-1 w-3 h-3 rounded-full bg-mealy-green cursor-nwse-resize"
                />
              </div>
            ))}
          </div>
        </div>
      </StateBlock>
    </Page>
  );
}
