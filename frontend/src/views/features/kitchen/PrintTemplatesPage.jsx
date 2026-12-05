import React, { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import Page from "../../../components/Page";
import { IconDeviceFloppy, IconPencil, IconPlus, IconStar, IconTrash } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import toast from "react-hot-toast";
import {
  createPrintTemplate,
  deletePrintTemplate,
  renderPrintTemplate,
  setDefaultPrintTemplate,
  updatePrintTemplate,
  usePrintTemplates,
} from "./kitchenApi";

const DOCUMENT_TYPES = [
  "receipt",
  "kot",
  "bill",
  "invoice",
  "refund",
  "void",
  "delivery",
  "shift_z",
  "label",
];

const DEFAULT_BODY = `{{store.name}}
{{store.address}}
Token: {{order.token_no}}
Total: {{order.total_minor}}`;

export default function PrintTemplatesPage() {
  const { t } = useTranslation();
  const [documentType, setDocumentType] = useState("receipt");
  const { data: templates, error, isLoading, mutate } = usePrintTemplates(documentType);

  const [form, setForm] = useState({
    id: null,
    name: "",
    template_data: DEFAULT_BODY,
    paper_size: 80,
    copies: 1,
    is_default: false,
  });
  const [preview, setPreview] = useState("");

  const list = useMemo(() => (Array.isArray(templates) ? templates : []), [templates]);

  if (isLoading) {
    return <Page className="px-8 py-6">{t("kitchen.loading_message")}</Page>;
  }

  if (error) {
    console.error(error);
    return <Page className="px-8 py-6">{t("kitchen.error_loading_orders")}</Page>;
  }

  const fieldClass =
    "block w-full lg:min-w-0 max-w-full rounded-lg px-4 py-2 text-restro-text bg-restro-gray border border-restro-border-green focus:outline-restro-button-hover";

  const onSave = async () => {
    if (!form.name) {
      toast.error(t("kitchen.error_processing_request"));
      return;
    }
    try {
      const payload = {
        name: form.name,
        template_data: form.template_data,
        paper_size: Number(form.paper_size) || 80,
        copies: Number(form.copies) || 1,
        is_default: form.is_default,
      };
      if (form.id) {
        await updatePrintTemplate(form.id, payload);
      } else {
        await createPrintTemplate({ ...payload, document_type: documentType });
      }
      toast.success(t("kitchen.templates_page.saved"));
      await mutate();
      setForm({
        id: null,
        name: "",
        template_data: DEFAULT_BODY,
        paper_size: 80,
        copies: 1,
        is_default: false,
      });
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("kitchen.error_processing_request"));
    }
  };

  const onEdit = (template) => {
    setForm({
      id: template.id,
      name: template.name || "",
      template_data: template.template_data || "",
      paper_size: template.paper_size || 80,
      copies: template.copies || 1,
      is_default: !!template.is_default,
    });
  };

  const onDelete = async (templateId) => {
    try {
      await deletePrintTemplate(templateId);
      toast.success(t("kitchen.templates_page.deleted"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("kitchen.error_processing_request"));
    }
  };

  const onSetDefault = async (templateId) => {
    try {
      await setDefaultPrintTemplate(templateId);
      toast.success(t("kitchen.templates_page.saved"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("kitchen.error_processing_request"));
    }
  };

  const onPreview = async (templateId) => {
    try {
      const res = await renderPrintTemplate(templateId, {
        payload: {
          store: { name: "RestroPro", address: "12 MG Road" },
          order: { id: 42, token_no: 7, total_minor: 72500, date: "2026-10-22" },
        },
      });
      setPreview(res?.data?.data?.rendered || "");
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("kitchen.error_processing_request"));
    }
  };

  return (
    <Page className="px-8 py-6">
      <h3 className="text-3xl font-light">{t("kitchen.templates_page.title")}</h3>
      <p className="text-sm text-gray-500 mt-1">{t("kitchen.templates_page.subtitle")}</p>

      <div className="mt-6 flex flex-wrap gap-2">
        {DOCUMENT_TYPES.map((type) => (
          <button
            key={type}
            onClick={() => setDocumentType(type)}
            className={`btn btn-xs ${
              documentType === type ? "btn-primary" : "border border-restro-border-green bg-transparent"
            }`}
          >
            {type}
          </button>
        ))}
      </div>

      <div className="mt-6 grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="flex flex-col gap-3">
          {list.length === 0 && (
            <div className="text-sm text-gray-500">{t("kitchen.templates_page.no_templates")}</div>
          )}
          {list.map((template) => (
            <div
              key={template.id}
              className="border border-restro-border-green rounded-2xl px-4 py-3 flex items-start justify-between gap-3"
            >
              <div>
                <p className="font-bold flex items-center gap-2">
                  {template.name}
                  {!!template.is_default && (
                    <span className="badge badge-sm badge-success">
                      {t("kitchen.templates_page.default_badge")}
                    </span>
                  )}
                </p>
                <pre className="text-xs text-gray-500 whitespace-pre-wrap mt-1">
                  {template.template_data}
                </pre>
              </div>
              <div className="flex items-center gap-2">
                {!template.is_default && (
                  <button
                    onClick={() => onSetDefault(template.id)}
                    className="btn btn-sm border border-restro-border-green bg-transparent"
                    title={t("kitchen.templates_page.set_default")}
                  >
                    <IconStar size={16} stroke={iconStroke} />
                  </button>
                )}
                <button
                  onClick={() => onPreview(template.id)}
                  className="btn btn-sm border border-restro-border-green bg-transparent"
                >
                  {t("kitchen.templates_page.preview")}
                </button>
                <button
                  onClick={() => onEdit(template)}
                  className="btn btn-sm border border-restro-border-green bg-transparent"
                >
                  <IconPencil size={16} stroke={iconStroke} />
                </button>
                <button
                  onClick={() => onDelete(template.id)}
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
            <label htmlFor="templateName" className="block mb-1">
              {t("kitchen.templates_page.name")}
            </label>
            <input
              id="templateName"
              className={fieldClass}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>

          <div className="mt-4 w-full lg:min-w-0 max-w-full">
            <label htmlFor="templateBody" className="block mb-1">
              {t("kitchen.templates_page.body")}
            </label>
            <textarea
              id="templateBody"
              rows={8}
              className={fieldClass}
              value={form.template_data}
              onChange={(e) => setForm({ ...form, template_data: e.target.value })}
            />
            <p className="text-xs mt-1">{t("kitchen.templates_page.placeholder_hint")}</p>
          </div>

          <div className="mt-4 w-full lg:min-w-0 max-w-full flex gap-3">
            <div className="flex-1">
              <label htmlFor="templatePaper" className="block mb-1">
                {t("kitchen.templates_page.paper_size")}
              </label>
              <select
                id="templatePaper"
                className={fieldClass}
                value={form.paper_size}
                onChange={(e) => setForm({ ...form, paper_size: e.target.value })}
              >
                <option value="80">80mm</option>
                <option value="58">58mm</option>
              </select>
            </div>
            <div className="flex-1">
              <label htmlFor="templateCopies" className="block mb-1">
                {t("kitchen.templates_page.copies")}
              </label>
              <input
                id="templateCopies"
                type="number"
                min="1"
                max="10"
                className={fieldClass}
                value={form.copies}
                onChange={(e) => setForm({ ...form, copies: e.target.value })}
              />
            </div>
          </div>

          <div className="mt-4 w-full lg:min-w-0 max-w-full flex items-center justify-between">
            <label htmlFor="templateDefault" className="flex items-center gap-2">
              {t("kitchen.templates_page.set_default")}
            </label>
            <input
              id="templateDefault"
              type="checkbox"
              className="checkbox"
              checked={form.is_default}
              onChange={(e) => setForm({ ...form, is_default: e.target.checked })}
            />
          </div>

          <button
            onClick={onSave}
            className="text-white w-full lg:min-w-0 max-w-full transition active:scale-95 rounded-xl px-4 py-2 mt-6 bg-restro-green hover:bg-restro-green-button-hover"
          >
            <IconDeviceFloppy size={18} stroke={iconStroke} />{" "}
            {form.id ? t("kitchen.templates_page.edit") : t("kitchen.templates_page.add")}
          </button>

          {preview && (
            <pre className="mt-4 p-3 rounded-xl bg-restro-gray text-xs whitespace-pre-wrap">
              {preview}
            </pre>
          )}
        </div>
      </div>
    </Page>
  );
}
