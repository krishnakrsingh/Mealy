import React, { useEffect, useMemo, useState } from "react";
import Page from "../../../components/Page";
import { IconArrowLeft, IconArrowRight, IconCheck } from "@tabler/icons-react";
import toast from "react-hot-toast";
import { usePlatformTranslation } from "../../../i18n/features/platform";
import {
  completeWizard,
  goToWizardStep,
  saveWizardStep,
  useWizardState,
} from "./api";
import { EmptyState, ErrorState, LoadingState } from "./StateBlocks";

/**
 * The onboarding setup wizard.
 *
 * The steps, their validation and their order come from the BACKEND
 * (`GET /api/v1/setup-wizard`), so the screen and the service can never drift
 * apart. The progress is stored server side: the tenant can leave and come
 * back.
 */
export default function SetupWizardPage() {
  const { t } = usePlatformTranslation();
  const { data: state, error, isLoading, mutate } = useWizardState();

  const [step, setStep] = useState(null);
  const [payload, setPayload] = useState({});
  const [errors, setErrors] = useState([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!state) return;
    setStep((current) => current || state.currentStep);
  }, [state]);

  const steps = useMemo(() => state?.steps || [], [state]);

  const currentStep = steps.find((entry) => entry.key === step);
  const currentData = useMemo(() => {
    if (!state || !step) return {};
    return state.data?.[step] || {};
  }, [state, step]);

  useEffect(() => {
    setPayload(currentData || {});
    setErrors([]);
  }, [currentData, step]);

  const update = (field, value) => {
    setPayload((current) => ({ ...current, [field]: value }));
    setErrors([]);
  };

  const updateRow = (collection, index, field, value) => {
    setPayload((current) => {
      const rows = Array.isArray(current[collection]) ? [...current[collection]] : [];
      rows[index] = { ...(rows[index] || {}), [field]: value };
      return { ...current, [collection]: rows };
    });
  };

  const addRow = (collection, template) => {
    setPayload((current) => ({
      ...current,
      [collection]: [...(current[collection] || []), template],
    }));
  };

  const removeRow = (collection, index) => {
    setPayload((current) => ({
      ...current,
      [collection]: (current[collection] || []).filter((_, position) => position !== index),
    }));
  };

  const save = async () => {
    setBusy(true);
    try {
      const result = await saveWizardStep(step, payload);
      toast.success(t("wizard.completed"));
      const nextStep = result?.data?.currentStep;
      setStep(nextStep || step);
      await mutate();
    } catch (err) {
      console.error(err);
      const details = err?.response?.data?.errors || [];
      setErrors(details.map((entry) => entry.message).filter(Boolean));
      toast.error(err?.response?.data?.message || t("wizard.stepInvalid"));
    } finally {
      setBusy(false);
    }
  };

  const jump = async (target) => {
    setBusy(true);
    try {
      await goToWizardStep(target);
      setStep(target);
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("common.somethingWentWrong"));
    } finally {
      setBusy(false);
    }
  };

  const finish = async () => {
    setBusy(true);
    try {
      await completeWizard();
      toast.success(t("wizard.completedSummary"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("common.somethingWentWrong"));
    } finally {
      setBusy(false);
    }
  };

  if (isLoading) {
    return (
      <Page className="px-8 py-6">
        <LoadingState label={t("common.loading")} />
      </Page>
    );
  }

  if (error) {
    return (
      <Page className="px-8 py-6">
        <ErrorState message={t("common.error")} onRetry={mutate} />
      </Page>
    );
  }

  const completedSteps = state?.completedSteps || [];
  const isLast = step === "review";

  return (
    <Page className="px-8 py-6">
      <h3 className="text-3xl font-light text-restro-text">{t("wizard.title")}</h3>
      <p className="mt-1 text-sm text-restro-gray">{t("wizard.subtitle")}</p>

      <div className="mt-6 flex flex-wrap gap-2">
        {steps.map((entry) => {
          const done = completedSteps.includes(entry.key);
          const active = entry.key === step;
          return (
            <button
              key={entry.key}
              type="button"
              onClick={() => jump(entry.key)}
              className={`rounded-lg border px-3 py-1.5 text-xs transition ${
                active
                  ? "border-restro-green bg-restro-green text-white"
                  : done
                    ? "border-restro-border-green text-restro-green"
                    : "border-restro-border-green text-restro-gray"
              }`}
            >
              {done ? <IconCheck size={12} className="mr-1 inline" /> : null}
              {t(`wizard.steps.${entry.key}`)}
            </button>
          );
        })}
      </div>

      {!currentStep ? (
        <EmptyState message={t("common.empty")} />
      ) : (
        <div className="mt-6 rounded-2xl border border-restro-border-green p-6">
          <h4 className="text-lg font-medium text-restro-text">
            {t(`wizard.steps.${currentStep.key}`)}
          </h4>

          {errors.length ? (
            <ul className="mt-4 space-y-1 rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-600">
              {errors.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          ) : null}

          <div className="mt-5 space-y-4">
            {currentStep.key === "business_profile" ? (
              <>
                <TextField
                  label={t("wizard.field.businessName")}
                  value={payload.businessName || ""}
                  onChange={(value) => update("businessName", value)}
                />
                <TextField
                  label={t("wizard.field.address")}
                  value={payload.address || ""}
                  onChange={(value) => update("address", value)}
                />
                <TextField
                  label={t("wizard.field.phone")}
                  value={payload.phone || ""}
                  onChange={(value) => update("phone", value)}
                />
                <TextField
                  label={t("wizard.field.email")}
                  value={payload.email || ""}
                  onChange={(value) => update("email", value)}
                />
              </>
            ) : null}

            {currentStep.key === "currency_gstin" ? (
              <>
                <TextField
                  label={t("wizard.field.currency")}
                  value={payload.currency || ""}
                  onChange={(value) => update("currency", value.toUpperCase())}
                />
                <TextField
                  label={t("wizard.field.gstin")}
                  value={payload.gstin || ""}
                  onChange={(value) => update("gstin", value.toUpperCase())}
                />
                <label className="flex items-center gap-2 text-sm text-restro-text">
                  <input
                    type="checkbox"
                    className="checkbox"
                    checked={payload.isGstRegistered !== false}
                    onChange={(event) => update("isGstRegistered", event.target.checked)}
                  />
                  {t("wizard.field.isGstRegistered")}
                </label>
              </>
            ) : null}

            {currentStep.key === "outlets" ? (
              <RowsEditor
                collection="outlets"
                rows={payload.outlets || []}
                template={{ name: "", code: "" }}
                fields={[
                  { key: "name", label: t("wizard.field.name") },
                  { key: "code", label: "Code" },
                ]}
                onAdd={() => addRow("outlets", { name: "", code: "" })}
                onRemove={(index) => removeRow("outlets", index)}
                onChange={(index, field, value) => updateRow("outlets", index, field, value)}
              />
            ) : null}

            {currentStep.key === "menu_categories" ? (
              <RowsEditor
                collection="categories"
                rows={payload.categories || []}
                template={{ title: "" }}
                fields={[{ key: "title", label: t("wizard.field.title") }]}
                onAdd={() => addRow("categories", { title: "" })}
                onRemove={(index) => removeRow("categories", index)}
                onChange={(index, field, value) => updateRow("categories", index, field, value)}
              />
            ) : null}

            {currentStep.key === "menu_items" ? (
              <RowsEditor
                collection="menuItems"
                rows={payload.menuItems || []}
                template={{ title: "", price: 0, category: "" }}
                fields={[
                  { key: "title", label: t("wizard.field.title") },
                  { key: "price", label: t("wizard.field.price"), type: "number" },
                  { key: "category", label: t("wizard.field.category") },
                ]}
                onAdd={() => addRow("menuItems", { title: "", price: 0, category: "" })}
                onRemove={(index) => removeRow("menuItems", index)}
                onChange={(index, field, value) => updateRow("menuItems", index, field, value)}
              />
            ) : null}

            {currentStep.key === "tables" ? (
              <RowsEditor
                collection="tables"
                rows={payload.tables || []}
                template={{ title: "", capacity: 2, floor: "" }}
                fields={[
                  { key: "title", label: t("wizard.field.title") },
                  { key: "capacity", label: t("wizard.field.capacity"), type: "number" },
                  { key: "floor", label: t("wizard.field.floor") },
                ]}
                onAdd={() => addRow("tables", { title: "", capacity: 2, floor: "" })}
                onRemove={(index) => removeRow("tables", index)}
                onChange={(index, field, value) => updateRow("tables", index, field, value)}
              />
            ) : null}

            {currentStep.key === "payment_methods" ? (
              <RowsEditor
                collection="paymentMethods"
                rows={payload.paymentMethods || []}
                template={{ title: "" }}
                fields={[{ key: "title", label: t("wizard.field.title") }]}
                onAdd={() => addRow("paymentMethods", { title: "" })}
                onRemove={(index) => removeRow("paymentMethods", index)}
                onChange={(index, field, value) => updateRow("paymentMethods", index, field, value)}
              />
            ) : null}

            {currentStep.key === "taxes" ? (
              <RowsEditor
                collection="taxes"
                rows={payload.taxes || []}
                template={{ title: "", rate: 0, type: "exclusive" }}
                fields={[
                  { key: "title", label: t("wizard.field.title") },
                  { key: "rate", label: t("wizard.field.rate"), type: "number" },
                ]}
                onAdd={() => addRow("taxes", { title: "", rate: 0, type: "exclusive" })}
                onRemove={(index) => removeRow("taxes", index)}
                onChange={(index, field, value) => updateRow("taxes", index, field, value)}
              />
            ) : null}

            {currentStep.key === "staff" ? (
              <RowsEditor
                collection="staff"
                rows={payload.staff || []}
                template={{ name: "", email: "", role: "user" }}
                fields={[
                  { key: "name", label: t("wizard.field.name") },
                  { key: "email", label: t("wizard.field.email") },
                  { key: "role", label: t("wizard.field.role") },
                ]}
                onAdd={() => addRow("staff", { name: "", email: "", role: "user" })}
                onRemove={(index) => removeRow("staff", index)}
                onChange={(index, field, value) => updateRow("staff", index, field, value)}
              />
            ) : null}

            {currentStep.key === "review" ? (
              <pre className="max-h-96 overflow-auto rounded-xl bg-restro-card-bg p-4 text-xs text-restro-text">
                {JSON.stringify(state?.data || {}, null, 2)}
              </pre>
            ) : null}
          </div>

          <div className="mt-6 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={save}
              className="rounded-lg bg-restro-green px-4 py-2 text-sm font-medium text-white transition hover:bg-restro-green-button-hover disabled:opacity-60"
            >
              {t("common.save")}
            </button>
            {isLast ? (
              <button
                type="button"
                disabled={busy}
                onClick={finish}
                className="rounded-lg border border-restro-border-green px-4 py-2 text-sm text-restro-text transition hover:bg-restro-button-hover disabled:opacity-60"
              >
                {t("wizard.complete")}
              </button>
            ) : null}
            {steps.map((entry, index) => {
              const currentIndex = steps.findIndex((candidate) => candidate.key === step);
              if (index !== currentIndex - 1) return null;
              return (
                <button
                  key={entry.key}
                  type="button"
                  disabled={busy}
                  onClick={() => jump(entry.key)}
                  className="rounded-lg border border-restro-border-green px-4 py-2 text-sm text-restro-text transition hover:bg-restro-button-hover disabled:opacity-60"
                >
                  <IconArrowLeft size={14} className="mr-1 inline" />
                  {t("common.back")}
                </button>
              );
            })}
            {steps.map((entry, index) => {
              const currentIndex = steps.findIndex((candidate) => candidate.key === step);
              if (index !== currentIndex + 1) return null;
              return (
                <button
                  key={entry.key}
                  type="button"
                  disabled={busy}
                  onClick={() => jump(entry.key)}
                  className="rounded-lg border border-restro-border-green px-4 py-2 text-sm text-restro-text transition hover:bg-restro-button-hover disabled:opacity-60"
                >
                  {t("common.next")}
                  <IconArrowRight size={14} className="ml-1 inline" />
                </button>
              );
            })}
          </div>
        </div>
      )}
    </Page>
  );
}

/** A single labelled input. */
function TextField({ label, value, onChange, type = "text" }) {
  return (
    <label className="block">
      <span className="text-sm text-restro-gray">{label}</span>
      <input
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1 w-full rounded-lg border border-restro-border-green bg-transparent px-3 py-2 text-sm text-restro-text"
      />
    </label>
  );
}

/** An editor for a list of rows (outlets, categories, items, ...). */
function RowsEditor({ collection, rows, fields, onAdd, onRemove, onChange }) {
  const { t } = usePlatformTranslation();

  return (
    <div className="space-y-3">
      {rows.map((row, index) => (
        <div key={`${collection}-${index}`} className="flex flex-wrap items-end gap-2">
          {fields.map((field) => (
            <label key={field.key} className="block flex-1 min-w-[140px]">
              <span className="text-xs text-restro-gray">{field.label}</span>
              <input
                type={field.type || "text"}
                value={row[field.key] ?? ""}
                onChange={(event) => onChange(index, field.key, event.target.value)}
                className="mt-1 w-full rounded-lg border border-restro-border-green bg-transparent px-3 py-2 text-sm text-restro-text"
              />
            </label>
          ))}
          <button
            type="button"
            onClick={() => onRemove(index)}
            className="rounded-lg border border-restro-border-green px-3 py-2 text-xs text-restro-red transition hover:bg-restro-bg-red"
          >
            {t("wizard.removeRow")}
          </button>
        </div>
      ))}

      <button
        type="button"
        onClick={onAdd}
        className="rounded-lg border border-restro-border-green px-3 py-2 text-xs text-restro-text transition hover:bg-restro-button-hover"
      >
        {t("wizard.addRow")}
      </button>
    </div>
  );
}
