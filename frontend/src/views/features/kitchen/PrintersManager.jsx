import React, { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  IconDeviceFloppy,
  IconPencil,
  IconPlus,
  IconPrinter,
  IconStar,
  IconTrash,
} from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import toast from "react-hot-toast";
import {
  checkPrinterStatus,
  createPrinter,
  deletePrinter,
  setDefaultPrinter,
  testPrinter,
  updatePrinter,
  usePrinters,
  usePrintTransports,
  useStations,
} from "./kitchenApi";

const EMPTY = {
  id: null,
  name: "",
  transport: "tcp",
  address: "",
  paper_size: 80,
  printer_type: "receipt",
  command_set: "escpos",
  encoding: "cp437",
  cut_type: "full",
  char_width: 42,
  station_id: null,
  is_default: false,
  is_active: true,
  notes: "",
};

export default function PrintersManager({ compact = false }) {
  const { t } = useTranslation();
  const { data: printers, error, isLoading, mutate } = usePrinters();
  const { data: transports } = usePrintTransports();
  const { data: stations } = useStations();
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);

  const list = useMemo(() => (Array.isArray(printers) ? printers : []), [printers]);
  const stationList = useMemo(() => (Array.isArray(stations) ? stations : []), [stations]);
  const transportList = useMemo(() => (Array.isArray(transports) ? transports : []), [transports]);

  if (isLoading) {
    return <div className="text-sm text-gray-500">{t("kitchen.loading_message")}</div>;
  }

  if (error) {
    console.error(error);
    return <div className="text-sm text-gray-500">{t("kitchen.error_loading_orders")}</div>;
  }

  const fieldClass =
    "block w-full lg:min-w-0 max-w-full rounded-lg px-4 py-2 text-restro-text bg-restro-gray border border-restro-border-green focus:outline-restro-button-hover";

  const onSave = async () => {
    if (!form.name) {
      toast.error(t("kitchen.error_processing_request"));
      return;
    }
    try {
      setSaving(true);
      const payload = {
        name: form.name,
        transport: form.transport,
        address: form.address || "",
        paper_size: Number(form.paper_size) || 80,
        printer_type: form.printer_type,
        command_set: form.command_set,
        encoding: form.encoding,
        cut_type: form.cut_type,
        char_width: Number(form.char_width) || 42,
        station_id: form.station_id ? Number(form.station_id) : null,
        is_default: form.is_default,
        is_active: form.is_active,
        notes: form.notes || null,
      };
      if (form.id) {
        await updatePrinter(form.id, payload);
      } else {
        await createPrinter(payload);
      }
      toast.success(t("kitchen.printers_page.saved"));
      await mutate();
      setForm(EMPTY);
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("kitchen.error_processing_request"));
    } finally {
      setSaving(false);
    }
  };

  const onEdit = (printer) => {
    setForm({
      id: printer.id,
      name: printer.name || "",
      transport: printer.transport || "tcp",
      address: printer.address || "",
      paper_size: printer.paper_size || 80,
      printer_type: printer.printer_type || "receipt",
      command_set: printer.command_set || "escpos",
      encoding: printer.encoding || "cp437",
      cut_type: printer.cut_type || "full",
      char_width: printer.char_width || 42,
      station_id: printer.station_id ?? null,
      is_default: !!printer.is_default,
      is_active: printer.is_active === undefined ? true : !!printer.is_active,
      notes: printer.notes || "",
    });
  };

  const onDelete = async (printerId) => {
    try {
      await deletePrinter(printerId);
      toast.success(t("kitchen.printers_page.deleted"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("kitchen.error_processing_request"));
    }
  };

  const onDefault = async (printerId) => {
    try {
      await setDefaultPrinter(printerId);
      toast.success(t("kitchen.printers_page.saved"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("kitchen.error_processing_request"));
    }
  };

  const onTest = async (printerId) => {
    try {
      const res = await testPrinter(printerId);
      const result = res?.data?.data;
      if (result?.ok) {
        toast.success(`${t("kitchen.printers_page.test_print")} · ${result.transport}`);
      } else {
        toast.error(result?.error || t("kitchen.error_processing_request"));
      }
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("kitchen.error_processing_request"));
    }
  };

  const onStatus = async (printerId) => {
    try {
      const res = await checkPrinterStatus(printerId);
      const result = res?.data?.data;
      if (result?.ok) {
        toast.success(t("kitchen.printers_page.check_status"));
      } else {
        toast.error(result?.error || t("kitchen.printers_page.transport_unavailable"));
      }
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("kitchen.error_processing_request"));
    }
  };

  return (
    <div className={compact ? "" : "mt-6"}>
      {!compact && (
        <>
          <h4 className="text-xl font-light">{t("kitchen.printers_page.title")}</h4>
          <p className="text-sm text-gray-500 mt-1">{t("kitchen.printers_page.subtitle")}</p>
        </>
      )}

      {/* transports */}
      <div className="mt-4">
        <p className="text-sm font-bold">{t("kitchen.printers_page.transports_title")}</p>
        <div className="mt-2 flex flex-col gap-1 text-xs text-gray-500">
          {transportList.map((entry) => (
            <div key={entry.name} className="flex items-center gap-2">
              <span
                className={`badge badge-xs ${entry.available ? "badge-success" : "badge-error"}`}
              />
              <span className="font-bold">{entry.label || entry.name}</span>
              <span>
                {entry.available
                  ? t("kitchen.printers_page.transport_available")
                  : `${t("kitchen.printers_page.transport_unavailable")}${
                      entry.reason ? ` - ${entry.reason}` : ""
                    }`}
              </span>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-6 grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="flex flex-col gap-3">
          {list.length === 0 && (
            <div className="text-sm text-gray-500">{t("kitchen.printers_page.no_printers")}</div>
          )}
          {list.map((printer) => (
            <div
              key={printer.id}
              className="border border-restro-border-green rounded-2xl px-4 py-3 flex items-start justify-between gap-3"
            >
              <div>
                <p className="font-bold flex items-center gap-2">
                  {printer.name}
                  {!!printer.is_default && (
                    <span className="badge badge-sm badge-success">
                      {t("kitchen.printers_page.default_badge")}
                    </span>
                  )}
                  {printer.printer_type === "kot" && (
                    <span className="badge badge-sm badge-info">KOT</span>
                  )}
                  {!printer.is_active && <span className="badge badge-sm badge-ghost">OFF</span>}
                </p>
                <p className="text-xs text-gray-500">
                  {printer.transport} · {printer.address || "-"} · {printer.paper_size}mm ·{" "}
                  {printer.command_set} · {printer.encoding} · {printer.cut_type}
                </p>
                {printer.last_status && (
                  <p className="text-xs text-gray-500">
                    {t("kitchen.printers_page.last_status")}: {printer.last_status}
                    {printer.last_error ? ` - ${printer.last_error}` : ""}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2">
                {!printer.is_default && (
                  <button
                    onClick={() => onDefault(printer.id)}
                    className="btn btn-sm border border-restro-border-green bg-transparent"
                    title={t("kitchen.printers_page.set_default")}
                  >
                    <IconStar size={16} stroke={iconStroke} />
                  </button>
                )}
                <button
                  onClick={() => onTest(printer.id)}
                  className="btn btn-sm border border-restro-border-green bg-transparent"
                  title={t("kitchen.printers_page.test_print")}
                >
                  <IconPrinter size={16} stroke={iconStroke} />
                </button>
                <button
                  onClick={() => onStatus(printer.id)}
                  className="btn btn-sm border border-restro-border-green bg-transparent"
                  title={t("kitchen.printers_page.check_status")}
                >
                  {t("kitchen.printers_page.status")}
                </button>
                <button
                  onClick={() => onEdit(printer)}
                  className="btn btn-sm border border-restro-border-green bg-transparent"
                >
                  <IconPencil size={16} stroke={iconStroke} />
                </button>
                <button
                  onClick={() => onDelete(printer.id)}
                  className="btn btn-sm border border-red-400 text-red-500 bg-transparent"
                >
                  <IconTrash size={16} stroke={iconStroke} />
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="text-gray-500 text-sm">
          <div className="w-full lg:min-w-0 max-w-full">
            <label htmlFor="printerName" className="block mb-1">
              {t("kitchen.printers_page.name")}
            </label>
            <input
              id="printerName"
              className={fieldClass}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>

          <div className="mt-4 w-full lg:min-w-0 max-w-full">
            <label htmlFor="printerTransport" className="block mb-1">
              {t("kitchen.printers_page.transport")}
            </label>
            <select
              id="printerTransport"
              className={fieldClass}
              value={form.transport}
              onChange={(e) => setForm({ ...form, transport: e.target.value })}
            >
              <option value="tcp">TCP</option>
              <option value="browser">Browser</option>
              <option value="agent">Agent</option>
              <option value="usb">USB</option>
              <option value="bluetooth">Bluetooth</option>
            </select>
          </div>

          <div className="mt-4 w-full lg:min-w-0 max-w-full">
            <label htmlFor="printerAddress" className="block mb-1">
              {t("kitchen.printers_page.address")}
            </label>
            <input
              id="printerAddress"
              className={fieldClass}
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
            />
            <p className="text-xs mt-1">{t("kitchen.printers_page.address_hint")}</p>
          </div>

          <div className="mt-4 w-full lg:min-w-0 max-w-full flex gap-3">
            <div className="flex-1">
              <label htmlFor="printerType" className="block mb-1">
                {t("kitchen.printers_page.printer_type")}
              </label>
              <select
                id="printerType"
                className={fieldClass}
                value={form.printer_type}
                onChange={(e) => setForm({ ...form, printer_type: e.target.value })}
              >
                <option value="receipt">receipt</option>
                <option value="kot">kot</option>
                <option value="label">label</option>
                <option value="report">report</option>
              </select>
            </div>
            <div className="flex-1">
              <label htmlFor="printerStation" className="block mb-1">
                {t("kitchen.printers_page.station")}
              </label>
              <select
                id="printerStation"
                className={fieldClass}
                value={form.station_id ?? ""}
                onChange={(e) =>
                  setForm({ ...form, station_id: e.target.value ? Number(e.target.value) : null })
                }
              >
                <option value="">{t("kitchen.printers_page.no_station")}</option>
                {stationList.map((station) => (
                  <option key={station.id} value={station.id}>
                    {station.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="mt-4 w-full lg:min-w-0 max-w-full flex gap-3">
            <div className="flex-1">
              <label htmlFor="printerPaper" className="block mb-1">
                {t("kitchen.printers_page.paper_size")}
              </label>
              <select
                id="printerPaper"
                className={fieldClass}
                value={form.paper_size}
                onChange={(e) => {
                  const size = Number(e.target.value);
                  setForm({
                    ...form,
                    paper_size: size,
                    char_width: size === 58 ? 32 : 42,
                  });
                }}
              >
                <option value="80">80mm</option>
                <option value="58">58mm</option>
              </select>
            </div>
            <div className="flex-1">
              <label htmlFor="printerCharWidth" className="block mb-1">
                {t("kitchen.printers_page.char_width")}
              </label>
              <input
                id="printerCharWidth"
                type="number"
                min="16"
                max="64"
                className={fieldClass}
                value={form.char_width}
                onChange={(e) => setForm({ ...form, char_width: e.target.value })}
              />
            </div>
          </div>

          <div className="mt-4 w-full lg:min-w-0 max-w-full flex gap-3">
            <div className="flex-1">
              <label htmlFor="printerCommandSet" className="block mb-1">
                {t("kitchen.printers_page.command_set")}
              </label>
              <select
                id="printerCommandSet"
                className={fieldClass}
                value={form.command_set}
                onChange={(e) => setForm({ ...form, command_set: e.target.value })}
              >
                <option value="escpos">escpos</option>
                <option value="star">star</option>
                <option value="tspl">tspl</option>
                <option value="zpl">zpl</option>
              </select>
            </div>
            <div className="flex-1">
              <label htmlFor="printerEncoding" className="block mb-1">
                {t("kitchen.printers_page.encoding")}
              </label>
              <select
                id="printerEncoding"
                className={fieldClass}
                value={form.encoding}
                onChange={(e) => setForm({ ...form, encoding: e.target.value })}
              >
                <option value="cp437">cp437</option>
                <option value="cp850">cp850</option>
                <option value="utf8">utf8</option>
              </select>
            </div>
            <div className="flex-1">
              <label htmlFor="printerCut" className="block mb-1">
                {t("kitchen.printers_page.cut_type")}
              </label>
              <select
                id="printerCut"
                className={fieldClass}
                value={form.cut_type}
                onChange={(e) => setForm({ ...form, cut_type: e.target.value })}
              >
                <option value="full">full</option>
                <option value="partial">partial</option>
                <option value="none">none</option>
              </select>
            </div>
          </div>

          <div className="mt-4 w-full lg:min-w-0 max-w-full flex items-center justify-between">
            <label htmlFor="printerDefault" className="flex items-center gap-2">
              {t("kitchen.printers_page.is_default")}
            </label>
            <input
              id="printerDefault"
              type="checkbox"
              className="checkbox"
              checked={form.is_default}
              onChange={(e) => setForm({ ...form, is_default: e.target.checked })}
            />
          </div>

          <div className="mt-4 w-full lg:min-w-0 max-w-full flex items-center justify-between">
            <label htmlFor="printerActive" className="flex items-center gap-2">
              {t("kitchen.printers_page.is_active")}
            </label>
            <input
              id="printerActive"
              type="checkbox"
              className="checkbox"
              checked={form.is_active}
              onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
            />
          </div>

          <button
            onClick={onSave}
            disabled={saving}
            className="text-white w-full lg:min-w-0 max-w-full transition active:scale-95 rounded-xl px-4 py-2 mt-6 bg-restro-green hover:bg-restro-green-button-hover"
          >
            <IconDeviceFloppy size={18} stroke={iconStroke} />{" "}
            {form.id ? t("kitchen.printers_page.edit") : t("kitchen.printers_page.add")}
          </button>
        </div>
      </div>
    </div>
  );
}
