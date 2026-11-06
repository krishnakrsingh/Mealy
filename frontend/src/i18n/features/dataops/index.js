/**
 * Data operations translations (import, export, files and the tenant data
 * lifecycle).
 *
 * The bundle is merged into the default "translation" namespace under the
 * `dataops` key, so `t("dataops.import.title")` works with a plain
 * `useTranslation()`. `useDataOpsTranslation()` additionally falls back to the
 * local English catalogue so a screen never renders a raw key.
 */

import { useCallback, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import en from "./en.json";

/** Namespace of this feature area. */
export const DATAOPS_NAMESPACE = "dataops";

/** The raw, nested catalogue. */
export const dataOpsTranslations = { en: { dataops: en } };

/**
 * Flatten the nested catalogue into "dataops.<path>" keys.
 * @param {object} source
 * @param {string} prefix
 * @param {object} target
 */
function flatten(source, prefix, target) {
  for (const [name, value] of Object.entries(source || {})) {
    const key = prefix ? `${prefix}.${name}` : name;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      flatten(value, key, target);
    } else {
      target[key] = value;
    }
  }
  return target;
}

/** Flat lookup table of every key of this feature. */
export const DATAOPS_TRANSLATION_KEYS = flatten(en, DATAOPS_NAMESPACE, {});

/** Instances the bundle was already wired to. */
const registered = new WeakSet();

/**
 * Merge the data operations catalogue into an i18next instance.
 * @param {import("i18next").i18n} i18n
 */
export function registerDataOpsTranslations(i18n) {
  if (!i18n || typeof i18n.addResourceBundle !== "function") return;

  const apply = () => {
    for (const [lng, bundle] of Object.entries(dataOpsTranslations)) {
      i18n.addResourceBundle(lng, "translation", bundle, true, false);
      i18n.addResourceBundle(lng, DATAOPS_NAMESPACE, en, true, false);
    }
  };

  apply();

  if (registered.has(i18n)) return;
  registered.add(i18n);

  if (typeof i18n.on === "function") {
    i18n.on("loaded", apply);
    i18n.on("languageChanged", apply);
  }
}

/**
 * Minimal `{{token}}` interpolation used by the local fallback.
 * @param {string} template
 * @param {object} [values]
 */
function interpolate(template, values = {}) {
  if (!values || typeof values !== "object") return template;
  return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (match, token) =>
    values[token] === undefined || values[token] === null ? match : String(values[token])
  );
}

/**
 * Translation hook of the data operations feature area.
 * @returns {{t: (key: string, values?: object) => string, i18n: object}}
 */
export function useDataOpsTranslation() {
  const { t: globalT, i18n } = useTranslation();

  useEffect(() => {
    registerDataOpsTranslations(i18n);
  }, [i18n]);

  const t = useCallback(
    (key, values) => {
      const translated = globalT(key, values);
      if (translated && translated !== key) return translated;

      const fallback = DATAOPS_TRANSLATION_KEYS[key];
      if (typeof fallback === "string") return interpolate(fallback, values);

      return translated || key;
    },
    [globalT]
  );

  return useMemo(() => ({ t, i18n }), [t]);
}

export default useDataOpsTranslation;
