/**
 * Buffet menus and service sessions: open a session with an expected stock
 * snapshot, record covers, close with actual consumption and show variance.
 */

import React, { useMemo, useState } from "react";
import { toast } from "react-hot-toast";
import { IconEye, IconPlus, IconRefresh, IconTrash } from "@tabler/icons-react";
import Page from "../../../components/Page";
import DataTable from "../../../components/ui/DataTable";
import Modal from "../../../components/ui/Modal";
import StatusBadge from "../../../components/ui/StatusBadge";
import { iconStroke } from "../../../config/config";
import {
  buffetApi,
  errorMessage,
  useBuffetMenu,
  useBuffetMenus,
  useBuffetReport,
  useBuffetSession,
  useBuffetSessions,
  useInventoryItemsProcurement,
  useLocations,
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

const parseList = (value) => {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
};

const number = (value, suffix = "") => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return "-";
  return `${parsed.toLocaleString(undefined, { maximumFractionDigits: 4 })}${suffix}`;
};

const shortDate = (value) => (value ? String(value).slice(0, 10) : "-");

export default function BuffetPage() {
  const [menu, setMenu] = useState({ name: "", price_per_cover: "" });
  const [lines, setLines] = useState([{ inventory_item_id: "", expected_per_cover: "" }]);
  const [savingMenu, setSavingMenu] = useState(false);
  const [menuDetailId, setMenuDetailId] = useState(null);

  const [sessionForm, setSessionForm] = useState({
    buffet_menu_id: "",
    expected_covers: "",
    location_id: "",
  });
  const [savingSession, setSavingSession] = useState(false);
  const [sessionDetailId, setSessionDetailId] = useState(null);
  const [coversInput, setCoversInput] = useState("");
  const [revenueInput, setRevenueInput] = useState("");
  const [actualConsumption, setActualConsumption] = useState({});
  const [busy, setBusy] = useState(false);

  const { data: menus, error: menusError, isLoading: menusLoading, mutate: reloadMenus } = useBuffetMenus();
  const { data: sessions, error: sessionsError, isLoading: sessionsLoading, mutate: reloadSessions } =
    useBuffetSessions();
  const { data: report } = useBuffetReport();
  const { data: items } = useInventoryItemsProcurement({ perPage: 200 });
  const { data: locations } = useLocations();
  const { data: menuDetail } = useBuffetMenu(menuDetailId);
  const { data: openMenu } = useBuffetMenu(sessionForm.buffet_menu_id ? Number(sessionForm.buffet_menu_id) : null);
  const {
    data: sessionDetail,
    error: sessionError,
    isLoading: sessionLoading,
    mutate: reloadSession,
  } = useBuffetSession(sessionDetailId);

  const itemById = useMemo(() => {
    const map = new Map();
    (items || []).forEach((item) => map.set(Number(item.id), item));
    return map;
  }, [items]);

  const expectedPreview = useMemo(() => {
    const covers = Number(sessionForm.expected_covers) || 0;
    return (openMenu?.items || []).map((line) => ({
      ...line,
      expected_quantity: Math.round((Number(line.expected_per_cover) || 0) * covers * 10000) / 10000,
    }));
  }, [openMenu, sessionForm.expected_covers]);

  const setLine = (index, key) => (event) =>
    setLines((current) =>
      current.map((line, i) => (i === index ? { ...line, [key]: event.target.value } : line))
    );

  const onCreateMenu = async (event) => {
    event.preventDefault();
    if (!menu.name.trim() || menu.price_per_cover === "") {
      toast.error("Enter the menu name and price per cover.");
      return;
    }
    setSavingMenu(true);
    try {
      await buffetApi.createMenu({
        name: menu.name.trim(),
        price_per_cover: Number(menu.price_per_cover) || 0,
        items: lines
          .filter((line) => line.inventory_item_id && Number(line.expected_per_cover) > 0)
          .map((line) => ({
            inventory_item_id: Number(line.inventory_item_id),
            expected_per_cover: Number(line.expected_per_cover),
          })),
      });
      toast.success("Buffet menu created.");
      setMenu({ name: "", price_per_cover: "" });
      setLines([{ inventory_item_id: "", expected_per_cover: "" }]);
      reloadMenus();
    } catch (err) {
      toast.error(errorMessage(err, "Could not create the menu."));
    } finally {
      setSavingMenu(false);
    }
  };

  const onOpenSession = async (event) => {
    event.preventDefault();
    if (!sessionForm.buffet_menu_id) {
      toast.error("Choose a buffet menu.");
      return;
    }
    setSavingSession(true);
    try {
      await buffetApi.openSession({
        buffet_menu_id: Number(sessionForm.buffet_menu_id),
        expected_covers: Number(sessionForm.expected_covers) || 0,
        location_id: sessionForm.location_id ? Number(sessionForm.location_id) : undefined,
      });
      toast.success("Buffet session opened.");
      setSessionForm({ buffet_menu_id: "", expected_covers: "", location_id: "" });
      reloadSessions();
    } catch (err) {
      toast.error(errorMessage(err, "Could not open the session."));
    } finally {
      setSavingSession(false);
    }
  };

  const openSessionDetail = (row) => {
    setSessionDetailId(row.id);
    setCoversInput(row.actual_covers ? String(row.actual_covers) : "");
    setRevenueInput(row.revenue ? String(row.revenue) : "");
    const initial = {};
    parseList(row.expected_consumption).forEach((line) => {
      initial[line.inventory_item_id] = "";
    });
    setActualConsumption(initial);
  };

  const onRecordCovers = async () => {
    if (!sessionDetail || Number(coversInput) <= 0) {
      toast.error("Enter the covers served so far.");
      return;
    }
    setBusy(true);
    try {
      await buffetApi.recordCovers(sessionDetail.id, Number(coversInput));
      toast.success("Covers recorded.");
      reloadSession();
      reloadSessions();
    } catch (err) {
      toast.error(errorMessage(err, "Could not record the covers."));
    } finally {
      setBusy(false);
    }
  };

  const onCloseSession = async () => {
    if (!sessionDetail) return;
    const covers = Number(coversInput);
    if (!covers || covers <= 0) {
      toast.error("Enter the final cover count before closing.");
      return;
    }
    const expected = parseList(sessionDetail.expected_consumption);
    const consumption = expected.map((line) => {
      const raw = actualConsumption[line.inventory_item_id];
      const item = itemById.get(Number(line.inventory_item_id));
      return {
        inventory_item_id: Number(line.inventory_item_id),
        actual_quantity: raw === "" || raw === undefined ? 0 : Number(raw),
        unit_cost: Number(item?.cost_price) || 0,
      };
    });
    setBusy(true);
    try {
      await buffetApi.closeSession(sessionDetail.id, {
        actual_covers: covers,
        revenue: Number(revenueInput) || 0,
        consumption,
      });
      toast.success("Session closed and consumption posted.");
      setSessionDetailId(null);
      reloadSessions();
    } catch (err) {
      toast.error(errorMessage(err, "Could not close the session."));
    } finally {
      setBusy(false);
    }
  };

  const menuColumns = [
    { key: "name", header: "Menu", render: (row) => row.name },
    {
      key: "price_per_cover",
      header: "Price per cover",
      type: "number",
      render: (row) => number(row.price_per_cover),
    },
    { key: "item_count", header: "Items", type: "number", render: (row) => row.item_count ?? 0 },
    {
      key: "is_active",
      header: "Status",
      render: (row) => <StatusBadge domain="generic" status={row.is_active ? "active" : "inactive"} />,
    },
    {
      key: "actions",
      header: "Actions",
      sortable: false,
      render: (row) => (
        <GhostButton type="button" onClick={() => setMenuDetailId(row.id)}>
          <IconEye size={16} stroke={iconStroke} /> Items
        </GhostButton>
      ),
    },
  ];

  const sessionColumns = [
    {
      key: "session_number",
      header: "Session",
      render: (row) => <span className="font-mono text-xs">{row.session_number || `#${row.id}`}</span>,
    },
    { key: "menu_name", header: "Menu", render: (row) => row.menu_name || "-" },
    { key: "opened_at", header: "Opened", render: (row) => shortDate(row.opened_at) },
    { key: "expected_covers", header: "Expected covers", type: "number", render: (row) => row.expected_covers ?? 0 },
    { key: "actual_covers", header: "Actual covers", type: "number", render: (row) => row.actual_covers ?? 0 },
    {
      key: "variance",
      header: "Cover variance",
      type: "number",
      render: (row) => {
        const variance = (Number(row.actual_covers) || 0) - (Number(row.expected_covers) || 0);
        return (
          <span className={variance < 0 ? "text-red-500" : variance > 0 ? "text-green-600" : ""}>
            {variance > 0 ? `+${variance}` : variance}
          </span>
        );
      },
    },
    { key: "total_cost", header: "Total cost", type: "number", render: (row) => number(row.total_cost) },
    { key: "waste_cost", header: "Waste cost", type: "number", render: (row) => number(row.waste_cost) },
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
        <GhostButton type="button" onClick={() => openSessionDetail(row)}>
          <IconEye size={16} stroke={iconStroke} /> Open
        </GhostButton>
      ),
    },
  ];

  const detailExpected = parseList(sessionDetail?.expected_consumption);
  const detailActual = parseList(sessionDetail?.actual_consumption);

  return (
    <Page>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-2xl text-restro-text">Buffet</h3>
          <p className="text-sm text-gray-500">
            Manage buffet menus and reconcile each service against its expected stock.
          </p>
        </div>
        <GhostButton
          type="button"
          onClick={() => {
            reloadMenus();
            reloadSessions();
          }}
        >
          <IconRefresh size={16} stroke={iconStroke} /> Refresh
        </GhostButton>
      </div>

      {report ? (
        <div className="mb-6 grid gap-3 sm:grid-cols-4">
          <StatTile label="Closed sessions" value={report.summary?.session_count ?? 0} />
          <StatTile label="Covers served" value={report.summary?.covers ?? 0} tone="good" />
          <StatTile label="Cost per cover" value={number(report.summary?.cost_per_cover)} />
          <StatTile label="Waste cost" value={number(report.summary?.waste_cost)} tone="warn" />
        </div>
      ) : null}

      <Card title="New buffet menu" subtitle="Set the expected consumption of each item per cover.">
        <form onSubmit={onCreateMenu} className="space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            <Field label="Menu name">
              <input
                className={inputClass}
                value={menu.name}
                onChange={(event) => setMenu({ ...menu, name: event.target.value })}
              />
            </Field>
            <Field label="Price per cover">
              <input
                className={inputClass}
                type="number"
                min="0"
                step="0.01"
                value={menu.price_per_cover}
                onChange={(event) => setMenu({ ...menu, price_per_cover: event.target.value })}
              />
            </Field>
          </div>
          <div className="space-y-2">
            {lines.map((line, index) => (
              <div key={index} className="grid gap-2 md:grid-cols-[1fr_200px_110px]">
                <select
                  className={inputClass}
                  value={line.inventory_item_id}
                  onChange={setLine(index, "inventory_item_id")}
                >
                  <option value="">Select item</option>
                  {(items || []).map((item) => (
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
                  placeholder="Expected per cover"
                  value={line.expected_per_cover}
                  onChange={setLine(index, "expected_per_cover")}
                />
                <GhostButton
                  type="button"
                  disabled={lines.length === 1}
                  onClick={() => setLines((current) => current.filter((_, i) => i !== index))}
                >
                  <IconTrash size={16} stroke={iconStroke} /> Remove
                </GhostButton>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap justify-between gap-2">
            <GhostButton
              type="button"
              onClick={() => setLines((current) => [...current, { inventory_item_id: "", expected_per_cover: "" }])}
            >
              <IconPlus size={16} stroke={iconStroke} /> Add item
            </GhostButton>
            <PrimaryButton type="submit" disabled={savingMenu}>
              {savingMenu ? "Saving..." : "Create menu"}
            </PrimaryButton>
          </div>
        </form>
      </Card>

      <Card title="Buffet menus">
        <DataTable
          columns={menuColumns}
          rows={menus}
          rowKey="id"
          loading={menusLoading}
          error={menusError}
          onRetry={() => reloadMenus()}
          emptyTitle="No buffet menus yet"
          emptyDescription="Create a menu to start opening buffet sessions."
          searchable={false}
          pageSize={10}
        />
      </Card>

      <Card title="Open a session" subtitle="The expected stock snapshot is created from the menu and covers.">
        <form onSubmit={onOpenSession} className="grid gap-4 md:grid-cols-4">
          <Field label="Buffet menu">
            <select
              className={inputClass}
              value={sessionForm.buffet_menu_id}
              onChange={(event) => setSessionForm({ ...sessionForm, buffet_menu_id: event.target.value })}
            >
              <option value="">Select menu</option>
              {(menus || []).map((row) => (
                <option key={row.id} value={row.id}>
                  {row.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Expected covers">
            <input
              className={inputClass}
              type="number"
              min="0"
              value={sessionForm.expected_covers}
              onChange={(event) => setSessionForm({ ...sessionForm, expected_covers: event.target.value })}
            />
          </Field>
          <Field label="Location">
            <select
              className={inputClass}
              value={sessionForm.location_id}
              onChange={(event) => setSessionForm({ ...sessionForm, location_id: event.target.value })}
            >
              <option value="">Select location</option>
              {(locations || []).map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}
                </option>
              ))}
            </select>
          </Field>
          <div className="flex items-end">
            <PrimaryButton type="submit" disabled={savingSession}>
              {savingSession ? "Opening..." : "Open session"}
            </PrimaryButton>
          </div>
        </form>
        {expectedPreview.length ? (
          <div className="mt-4 overflow-x-auto">
            <table className="table table-sm w-full">
              <thead>
                <tr>
                  <th>Expected stock</th>
                  <th>Per cover</th>
                  <th>For the covers</th>
                </tr>
              </thead>
              <tbody>
                {expectedPreview.map((line) => (
                  <tr key={line.inventory_item_id}>
                    <td>{line.item_title || itemById.get(Number(line.inventory_item_id))?.title || "-"}</td>
                    <td>{number(line.expected_per_cover)}</td>
                    <td>{number(line.expected_quantity)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </Card>

      <Card title="Sessions" subtitle="Open sessions accept covers; closed sessions show the final variance.">
        <DataTable
          columns={sessionColumns}
          rows={sessions}
          rowKey="id"
          loading={sessionsLoading}
          error={sessionsError}
          onRetry={() => reloadSessions()}
          emptyTitle="No buffet sessions yet"
          emptyDescription="Open a session when service starts."
          searchable={false}
          pageSize={10}
        />
      </Card>

      <Modal
        open={Boolean(menuDetailId)}
        onClose={() => setMenuDetailId(null)}
        title={menuDetail ? menuDetail.name : "Buffet menu"}
        footer={
          <GhostButton type="button" onClick={() => setMenuDetailId(null)}>
            Close
          </GhostButton>
        }
      >
        {!menuDetail ? <LoadingState label="Loading menu..." /> : null}
        {menuDetail ? (
          <div className="space-y-3">
            <p className="text-sm text-gray-500">
              Price per cover: <span className="font-semibold text-restro-text">{number(menuDetail.price_per_cover)}</span>
            </p>
            {(menuDetail.items || []).length === 0 ? (
              <EmptyState label="No items on this menu" />
            ) : (
              <table className="table table-sm w-full">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th>Expected per cover</th>
                  </tr>
                </thead>
                <tbody>
                  {menuDetail.items.map((line) => (
                    <tr key={line.id || line.inventory_item_id}>
                      <td>{line.item_title}</td>
                      <td>{number(line.expected_per_cover)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(sessionDetailId)}
        onClose={() => setSessionDetailId(null)}
        title={sessionDetail ? `Session ${sessionDetail.session_number || `#${sessionDetail.id}`}` : "Buffet session"}
        footer={
          <GhostButton type="button" onClick={() => setSessionDetailId(null)}>
            Close
          </GhostButton>
        }
      >
        {sessionLoading ? <LoadingState label="Loading session..." /> : null}
        {sessionError ? <ErrorState label="Could not load the session" onRetry={() => reloadSession()} /> : null}
        {!sessionLoading && !sessionError && sessionDetail ? (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <StatTile label="Expected covers" value={sessionDetail.expected_covers ?? 0} />
              <StatTile label="Actual covers" value={sessionDetail.actual_covers ?? 0} tone="good" />
              <StatTile
                label="Cover variance"
                value={(Number(sessionDetail.actual_covers) || 0) - (Number(sessionDetail.expected_covers) || 0)}
                tone={
                  (Number(sessionDetail.actual_covers) || 0) < (Number(sessionDetail.expected_covers) || 0)
                    ? "bad"
                    : "good"
                }
              />
            </div>

            <div className="grid gap-2 text-sm sm:grid-cols-2">
              <p>
                <span className="text-gray-500">Menu:</span> {sessionDetail.menu_name || "-"}
              </p>
              <p>
                <span className="text-gray-500">Status:</span>{" "}
                <StatusPill status={sessionDetail.status} label={label(sessionDetail.status)} />
              </p>
              <p>
                <span className="text-gray-500">Total cost:</span> {number(sessionDetail.total_cost)}
              </p>
              <p>
                <span className="text-gray-500">Waste cost:</span> {number(sessionDetail.waste_cost)}
              </p>
            </div>

            {detailExpected.length ? (
              <div className="overflow-x-auto">
                <table className="table table-sm w-full">
                  <thead>
                    <tr>
                      <th>Item</th>
                      <th>Expected</th>
                      <th>Actual</th>
                      <th>Variance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detailExpected.map((line) => {
                      const item = itemById.get(Number(line.inventory_item_id));
                      const actualLine = detailActual.find(
                        (entry) => Number(entry.inventory_item_id) === Number(line.inventory_item_id)
                      );
                      const actual =
                        sessionDetail.status === "open"
                          ? actualConsumption[line.inventory_item_id] ?? ""
                          : actualLine?.actual_quantity ?? "";
                      const variance =
                        actual === "" ? null : (Number(line.expected_quantity) || 0) - (Number(actual) || 0);
                      return (
                        <tr key={line.inventory_item_id}>
                          <td>{item?.title || `#${line.inventory_item_id}`}</td>
                          <td>{number(line.expected_quantity)}</td>
                          <td>
                            {sessionDetail.status === "open" ? (
                              <input
                                className={inputClass}
                                type="number"
                                min="0"
                                step="0.0001"
                                value={actualConsumption[line.inventory_item_id] ?? ""}
                                onChange={(event) =>
                                  setActualConsumption((current) => ({
                                    ...current,
                                    [line.inventory_item_id]: event.target.value,
                                  }))
                                }
                              />
                            ) : (
                              number(actual)
                            )}
                          </td>
                          <td
                            className={
                              variance === null
                                ? ""
                                : variance < 0
                                  ? "text-red-500"
                                  : variance > 0
                                    ? "text-green-600"
                                    : ""
                            }
                          >
                            {variance === null ? "-" : number(variance)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState label="No expected consumption snapshot" />
            )}

            {sessionDetail.status === "open" ? (
              <div className="rounded-xl border border-restro-border-green p-3">
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Covers so far">
                    <input
                      className={inputClass}
                      type="number"
                      min="0"
                      value={coversInput}
                      onChange={(event) => setCoversInput(event.target.value)}
                    />
                  </Field>
                  <Field label="Revenue">
                    <input
                      className={inputClass}
                      type="number"
                      min="0"
                      step="0.01"
                      value={revenueInput}
                      onChange={(event) => setRevenueInput(event.target.value)}
                    />
                  </Field>
                  <div className="flex flex-wrap items-end gap-2">
                    <GhostButton type="button" disabled={busy} onClick={onRecordCovers}>
                      Record covers
                    </GhostButton>
                    <PrimaryButton type="button" disabled={busy} onClick={onCloseSession}>
                      {busy ? "Saving..." : "Close session"}
                    </PrimaryButton>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </Page>
  );
}
