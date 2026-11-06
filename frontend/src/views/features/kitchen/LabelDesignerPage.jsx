/**
 * Label designer — shelf tags and price labels. Each template stores a paper
 * size (mm) and a JSON list of positioned elements the backend renders to
 * ESC/POS raster data.
 */

import React, { useState } from "react";
import {
  IconBarcode,
  IconDeviceFloppy,
  IconPencil,
  IconPlus,
  IconTag,
  IconTrash,
} from "@tabler/icons-react";
import Page from "../../../components/Page";
import {
  DataTable,
  EmptyState,
  ErrorState,
  LoadingState,
  Modal,
  StatusBadge,
} from "../../../components/ui";
import { iconStroke } from "../../../config/config";
import toast from "react-hot-toast";
import {
  createLabelTemplate,
  deleteLabelTemplate,
  updateLabelTemplate,
  useLabelTemplates,
  usePrinters,
} from "./api";

const ELEMENT_TYPES = [
  { value: "text", label: "Text" },
  { value: "item_name", label: "Item name" },
  { value: "price", label: "Price" },
  { value: "barcode", label: "Barcode" },
  { value: "qr", label: "QR code" },
  { value: "logo_box", label: "Logo box" },
];

const BARCODE_TYPES = ["CODE128", "EAN13", "EAN8", "UPCA", "CODE39", "ITF14", "QR"];

const EMPTY_TEMPLATE = {
  name: "",
  paper_width_mm: 50,
  paper_height_mm: 30,
  dpi: 203,
  is_default: false,
  is_active: true,
  printer_id: "",
  layout: [],
};

const apiError = (error, fallback) =>
  error?.response?.data?.message || error?.message || fallback;

function defaultElement(type, index) {
  const sizes = {
    barcode: { w: 40, h: 12 },
    qr: { w: 18, h: 18 },
    logo_box: { w: 20, h: 10 },
    price: { w: 20, h: 6 },
    item_name: { w: 36, h: 6 },
    text: { w: 30, h: 6 },
  };
  const size = sizes[type] || sizes.text;
  return {
    id: `el_${Date.now()}_${index}`,
    type,
    x: 2,
    y: 2 + index * 3,
    w: size.w,
    h: size.h,
    align: "left",
    bold: false,
    barcode_type: type === "qr" ? "QR" : "CODE128",
    module_dots: 2,
    field: null,
    text: type === "text" ? "Text" : "",
  };
}

function elementName(type) {
  return ELEMENT_TYPES.find((entry) => entry.value === type)?.label || type;
}

export default function LabelDesignerPage({ embedded = false }) {
  const {
    data: templates,
    error,
    isLoading,
    mutate,
  } = useLabelTemplates();
  const { data: printers } = usePrinters();

  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(EMPTY_TEMPLATE);
  const [busy, setBusy] = useState(false);

  const openCreate = () => {
    setForm({ ...EMPTY_TEMPLATE, layout: [] });
    setModal({ mode: "create" });
  };

  const openEdit = (template) => {
    setForm({
      name: template.name || "",
      paper_width_mm: Number(template.paper_width_mm) || 50,
      paper_height_mm: Number(template.paper_height_mm) || 30,
      dpi: Number(template.dpi) || 203,
      is_default: Number(template.is_default) === 1,
      is_active: Number(template.is_active) !== 0,
      printer_id: template.printer_id || "",
      layout: Array.isArray(template.layout)
        ? template.layout.map((element, index) => ({
            ...element,
            id: element.id || `el_${index + 1}`,
          }))
        : [],
    });
    setModal({ mode: "edit", template });
  };

  const save = async () => {
    if (!form.name.trim()) {
      toast.error("Label template name is required");
      return;
    }
    const payload = {
      name: form.name.trim(),
      paper_width_mm: Number(form.paper_width_mm) || 50,
      paper_height_mm: Number(form.paper_height_mm) || 30,
      dpi: Number(form.dpi) || 203,
      layout: form.layout,
      is_default: Boolean(form.is_default),
      is_active: Boolean(form.is_active),
      printer_id: form.printer_id ? Number(form.printer_id) : null,
    };
    setBusy(true);
    try {
      if (modal?.mode === "edit") {
        await updateLabelTemplate(modal.template.id, payload);
      } else {
        await createLabelTemplate(payload);
      }
      toast.success("Label template saved");
      setModal(null);
      await mutate();
    } catch (error) {
      toast.error(apiError(error, "Could not save the label template"));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (template) => {
    if (!window.confirm(`Delete the label template "${template.name}"?`)) return;
    try {
      await deleteLabelTemplate(template.id);
      toast.success("Label template deleted");
      await mutate();
    } catch (error) {
      toast.error(apiError(error, "Could not delete the label template"));
    }
  };

  const addElement = (type) => {
    setForm((current) => ({
      ...current,
      layout: [...current.layout, defaultElement(type, current.layout.length)],
    }));
  };

  const updateElement = (index, patch) => {
    setForm((current) => ({
      ...current,
      layout: current.layout.map((element, position) =>
        position === index ? { ...element, ...patch } : element
      ),
    }));
  };

  const removeElement = (index) => {
    setForm((current) => ({
      ...current,
      layout: current.layout.filter((element, position) => position !== index),
    }));
  };

  const previewWidth = Math.max(10, Math.min(200, Number(form.paper_width_mm) || 50));
  const previewHeight = Math.max(10, Math.min(300, Number(form.paper_height_mm) || 30));
  const scale = Math.min(6, 380 / previewWidth);

  const renderPreviewElement = (element, index) => {
    const style = {
      position: "absolute",
      left: (Number(element.x) || 0) * scale,
      top: (Number(element.y) || 0) * scale,
      width: Math.max(1, (Number(element.w) || 1) * scale),
      height: Math.max(1, (Number(element.h) || 1) * scale),
      overflow: "hidden",
      textAlign: element.align || "left",
    };
    if (element.type === "barcode") {
      return (
        <div
          key={element.id || index}
          style={{
            ...style,
            backgroundImage:
              "repeating-linear-gradient(90deg,#111 0,#111 1px,#fff 1px,#fff 3px)",
          }}
        />
      );
    }
    if (element.type === "qr") {
      return (
        <div
          key={element.id || index}
          style={{
            ...style,
            backgroundImage:
              "repeating-conic-gradient(#111 0% 25%, #fff 0% 50%)",
            backgroundSize: "6px 6px",
          }}
        />
      );
    }
    if (element.type === "logo_box") {
      return (
        <div
          key={element.id || index}
          style={{
            ...style,
            border: "1px dashed #9ca3af",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 8,
            color: "#6b7280",
          }}
        >
          LOGO
        </div>
      );
    }
    const text =
      element.type === "item_name"
        ? "Item name"
        : element.type === "price"
          ? "123.00"
          : element.text || "Text";
    return (
      <div
        key={element.id || index}
        style={{
          ...style,
          fontSize: Math.max(6, (Number(element.h) || 6) * scale * 0.45),
          fontWeight: element.bold ? 700 : 400,
          color: "#111",
          whiteSpace: "pre-wrap",
        }}
      >
        {text}
      </div>
    );
  };

  const columns = [
    {
      key: "name",
      header: "Template",
      sortable: true,
      render: (template) => (
        <div className="flex items-center gap-2">
          <IconTag size={16} stroke={iconStroke} aria-hidden="true" />
          <div>
            <p className="font-semibold text-foreground">{template.name}</p>
            {Number(template.is_default) === 1 ? (
              <span className="rounded bg-restro-green-10 px-1 text-[10px] font-bold text-restro-green">
                Default
              </span>
            ) : null}
          </div>
        </div>
      ),
    },
    {
      key: "paper_width_mm",
      header: "Paper",
      sortable: false,
      render: (template) => (
        <span className="text-sm tabular-nums text-restro-text">
          {template.paper_width_mm} × {template.paper_height_mm} mm
        </span>
      ),
    },
    {
      key: "dpi",
      header: "DPI",
      sortable: false,
      render: (template) => (
        <span className="text-sm tabular-nums text-restro-text">{template.dpi}</span>
      ),
    },
    {
      key: "layout",
      header: "Elements",
      sortable: false,
      render: (template) => (
        <span className="text-sm tabular-nums text-restro-text">
          {Array.isArray(template.layout) ? template.layout.length : 0}
        </span>
      ),
    },
    {
      key: "is_active",
      header: "Status",
      sortable: false,
      render: (template) => (
        <StatusBadge
          domain="generic"
          status={Number(template.is_active) === 0 ? "inactive" : "active"}
        />
      ),
    },
    {
      key: "actions",
      header: "Actions",
      sortable: false,
      render: (template) => (
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => openEdit(template)}
            aria-label={`Edit ${template.name}`}
            className="rounded-lg p-1.5 text-restro-text transition hover:bg-restro-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
          >
            <IconPencil size={16} stroke={iconStroke} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => remove(template)}
            aria-label={`Delete ${template.name}`}
            className="rounded-lg p-1.5 text-restro-red transition hover:bg-restro-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
          >
            <IconTrash size={16} stroke={iconStroke} aria-hidden="true" />
          </button>
        </div>
      ),
    },
  ];

  const body = (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight text-foreground">
            <IconBarcode size={24} stroke={iconStroke} aria-hidden="true" />
            Label designer
          </h1>
          <p className="mt-1 text-sm text-restro-text">
            Design shelf tags and price labels with a live preview of the paper size.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 rounded-xl border border-restro-border-green bg-restro-green px-4 py-2 text-sm font-bold text-white transition hover:bg-restro-green-button-hover"
        >
          <IconPlus size={18} stroke={iconStroke} aria-hidden="true" />
          New label template
        </button>
      </div>

      {isLoading ? (
        <LoadingState label="Loading label templates…" />
      ) : error ? (
        <ErrorState
          title="Could not load label templates"
          description={error?.response?.data?.message || null}
          onRetry={mutate}
        />
      ) : templates.length === 0 ? (
        <EmptyState
          title="No label templates yet"
          description="Create a template, set the paper size and position the elements."
          action={
            <button
              type="button"
              onClick={openCreate}
              className="rounded-xl bg-restro-green px-4 py-2 text-sm font-bold text-white"
            >
              New label template
            </button>
          }
        />
      ) : (
        <DataTable
          columns={columns}
          rows={templates}
          rowKey="id"
          searchable={false}
          pageSize={10}
          caption="Label templates"
        />
      )}

      <Modal
        open={Boolean(modal)}
        onClose={() => setModal(null)}
        title={modal?.mode === "edit" ? "Edit label template" : "New label template"}
        size="xl"
      >
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-sm font-semibold text-foreground sm:col-span-2">
                Name
                <input
                  type="text"
                  value={form.name}
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                  placeholder="Shelf tag 50 × 30"
                  className="rounded-xl border border-restro-border-green bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
                />
              </label>
              <label className="flex flex-col gap-1 text-sm font-semibold text-foreground">
                Width (mm)
                <input
                  type="number"
                  min="10"
                  max="200"
                  value={form.paper_width_mm}
                  onChange={(event) =>
                    setForm({ ...form, paper_width_mm: event.target.value })
                  }
                  className="rounded-xl border border-restro-border-green bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
                />
              </label>
              <label className="flex flex-col gap-1 text-sm font-semibold text-foreground">
                Height (mm)
                <input
                  type="number"
                  min="10"
                  max="300"
                  value={form.paper_height_mm}
                  onChange={(event) =>
                    setForm({ ...form, paper_height_mm: event.target.value })
                  }
                  className="rounded-xl border border-restro-border-green bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
                />
              </label>
              <label className="flex flex-col gap-1 text-sm font-semibold text-foreground">
                DPI
                <input
                  type="number"
                  min="100"
                  max="600"
                  value={form.dpi}
                  onChange={(event) => setForm({ ...form, dpi: event.target.value })}
                  className="rounded-xl border border-restro-border-green bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
                />
              </label>
              <label className="flex flex-col gap-1 text-sm font-semibold text-foreground">
                Printer
                <select
                  value={form.printer_id}
                  onChange={(event) =>
                    setForm({ ...form, printer_id: event.target.value })
                  }
                  className="rounded-xl border border-restro-border-green bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
                >
                  <option value="">Browser / default queue</option>
                  {(Array.isArray(printers) ? printers : []).map((printer) => (
                    <option key={printer.id} value={printer.id}>
                      {printer.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="mt-3 flex flex-wrap gap-4">
              <label className="flex items-center gap-2 text-sm text-foreground">
                <input
                  type="checkbox"
                  checked={form.is_default}
                  onChange={(event) =>
                    setForm({ ...form, is_default: event.target.checked })
                  }
                  className="checkbox checkbox-sm"
                />
                Default template
              </label>
              <label className="flex items-center gap-2 text-sm text-foreground">
                <input
                  type="checkbox"
                  checked={form.is_active}
                  onChange={(event) =>
                    setForm({ ...form, is_active: event.target.checked })
                  }
                  className="checkbox checkbox-sm"
                />
                Active
              </label>
            </div>

            <div className="mt-5">
              <p className="text-sm font-bold text-foreground">Elements</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {ELEMENT_TYPES.map((entry) => (
                  <button
                    key={entry.value}
                    type="button"
                    onClick={() => addElement(entry.value)}
                    className="rounded-lg border border-restro-border-green px-2.5 py-1.5 text-xs font-semibold text-restro-text transition hover:bg-restro-button-hover"
                  >
                    + {entry.label}
                  </button>
                ))}
              </div>

              {form.layout.length === 0 ? (
                <p className="mt-3 rounded-xl border border-dashed border-restro-border-green px-3 py-6 text-center text-sm text-restro-text">
                  Add an element to start the layout.
                </p>
              ) : (
                <div className="mt-3 flex max-h-96 flex-col gap-2 overflow-y-auto pr-1">
                  {form.layout.map((element, index) => (
                    <div
                      key={element.id || index}
                      className="rounded-xl border border-restro-border-green p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm font-bold text-foreground">
                          {elementName(element.type)}{" "}
                          <span className="text-xs font-normal text-restro-text">
                            #{index + 1}
                          </span>
                        </p>
                        <button
                          type="button"
                          onClick={() => removeElement(index)}
                          aria-label="Remove element"
                          className="rounded-lg p-1 text-restro-red transition hover:bg-restro-button-hover"
                        >
                          <IconTrash size={14} stroke={iconStroke} aria-hidden="true" />
                        </button>
                      </div>

                      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                        <label className="flex flex-col gap-1 text-xs font-semibold text-restro-text">
                          X (mm)
                          <input
                            type="number"
                            value={element.x}
                            onChange={(event) =>
                              updateElement(index, { x: event.target.value })
                            }
                            className="rounded-lg border border-restro-border-green bg-background px-2 py-1.5 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
                          />
                        </label>
                        <label className="flex flex-col gap-1 text-xs font-semibold text-restro-text">
                          Y (mm)
                          <input
                            type="number"
                            value={element.y}
                            onChange={(event) =>
                              updateElement(index, { y: event.target.value })
                            }
                            className="rounded-lg border border-restro-border-green bg-background px-2 py-1.5 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
                          />
                        </label>
                        <label className="flex flex-col gap-1 text-xs font-semibold text-restro-text">
                          W (mm)
                          <input
                            type="number"
                            value={element.w}
                            onChange={(event) =>
                              updateElement(index, { w: event.target.value })
                            }
                            className="rounded-lg border border-restro-border-green bg-background px-2 py-1.5 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
                          />
                        </label>
                        <label className="flex flex-col gap-1 text-xs font-semibold text-restro-text">
                          H (mm)
                          <input
                            type="number"
                            value={element.h}
                            onChange={(event) =>
                              updateElement(index, { h: event.target.value })
                            }
                            className="rounded-lg border border-restro-border-green bg-background px-2 py-1.5 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
                          />
                        </label>
                      </div>

                      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <label className="flex flex-col gap-1 text-xs font-semibold text-restro-text">
                          Align
                          <select
                            value={element.align || "left"}
                            onChange={(event) =>
                              updateElement(index, { align: event.target.value })
                            }
                            className="rounded-lg border border-restro-border-green bg-background px-2 py-1.5 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
                          >
                            <option value="left">Left</option>
                            <option value="center">Center</option>
                            <option value="right">Right</option>
                          </select>
                        </label>

                        {element.type === "barcode" || element.type === "qr" ? (
                          <label className="flex flex-col gap-1 text-xs font-semibold text-restro-text">
                            Barcode format
                            <select
                              value={element.barcode_type || "CODE128"}
                              onChange={(event) =>
                                updateElement(index, { barcode_type: event.target.value })
                              }
                              className="rounded-lg border border-restro-border-green bg-background px-2 py-1.5 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
                            >
                              {BARCODE_TYPES.map((format) => (
                                <option key={format} value={format}>
                                  {format}
                                </option>
                              ))}
                            </select>
                          </label>
                        ) : null}

                        <label className="flex items-center gap-2 self-end pb-1.5 text-xs font-semibold text-foreground">
                          <input
                            type="checkbox"
                            checked={Boolean(element.bold)}
                            onChange={(event) =>
                              updateElement(index, { bold: event.target.checked })
                            }
                            className="checkbox checkbox-sm"
                          />
                          Bold
                        </label>
                      </div>

                      {element.type === "text" ? (
                        <label className="mt-2 flex flex-col gap-1 text-xs font-semibold text-restro-text">
                          Text
                          <input
                            type="text"
                            value={element.text || ""}
                            onChange={(event) =>
                              updateElement(index, { text: event.target.value })
                            }
                            className="rounded-lg border border-restro-border-green bg-background px-2 py-1.5 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
                          />
                        </label>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div>
            <p className="text-sm font-bold text-foreground">Live preview</p>
            <p className="mt-1 text-xs text-restro-text">
              {previewWidth} × {previewHeight} mm · {form.dpi} dpi
            </p>
            <div className="mt-3 flex justify-center rounded-xl bg-restro-bg-gray p-4">
              <div
                className="relative overflow-hidden rounded bg-white shadow"
                style={{
                  width: previewWidth * scale,
                  height: previewHeight * scale,
                }}
              >
                {form.layout.length === 0 ? (
                  <p className="absolute inset-0 flex items-center justify-center text-xs text-gray-400">
                    Empty label
                  </p>
                ) : (
                  form.layout.map(renderPreviewElement)
                )}
              </div>
            </div>
            <p className="mt-3 text-xs text-restro-text">
              Positions and sizes are in millimetres. The backend converts them to
              printer dots at the selected DPI.
            </p>
          </div>
        </div>

        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setModal(null)}
            className="rounded-xl border border-restro-border-green px-4 py-2 text-sm font-semibold text-restro-text transition hover:bg-restro-button-hover"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={save}
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-xl bg-restro-green px-4 py-2 text-sm font-bold text-white transition hover:bg-restro-green-button-hover disabled:opacity-50"
          >
            <IconDeviceFloppy size={16} stroke={iconStroke} aria-hidden="true" />
            Save template
          </button>
        </div>
      </Modal>
    </>
  );

  if (embedded) return body;
  return <Page className="px-4 py-3">{body}</Page>;
}
