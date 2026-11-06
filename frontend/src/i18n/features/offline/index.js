/**
 * Offline feature translations (sync status, offline sales, conflicts).
 *
 * The bundle follows the same pattern as the other feature areas: it is
 * merged into the default "translation" namespace under the `offline` key,
 * so `t("offline.status.title")` works with a plain `useTranslation()`, and
 * `useOfflineTranslation()` falls back to the local English catalogue so a
 * screen never renders a raw key.
 */

import { useCallback, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import en from "./en.json";

/** Namespace of this feature area. */
export const OFFLINE_NAMESPACE = "offline";

/** The raw, nested catalogue. */
export const offlineTranslations = { en: { offline: en } };

/**
 * Flatten the nested catalogue into "offline.<path>" keys.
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
export const OFFLINE_TRANSLATION_KEYS = flatten(en, OFFLINE_NAMESPACE, {});

/** Instances the bundle was already wired to. */
const registered = new WeakSet();

/**
 * Merge the offline catalogue into an i18next instance.
 *
 * @param {import("i18next").i18n} i18n
 */
export function registerOfflineTranslations(i18n) {
  if (!i18n || typeof i18n.addResourceBundle !== "function") return;

  const apply = () => {
    for (const [lng, bundle] of Object.entries(offlineTranslations)) {
      i18n.addResourceBundle(lng, "translation", bundle, true, false);
      i18n.addResourceBundle(lng, OFFLINE_NAMESPACE, en, true, false);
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
 * Translation hook of the offline feature area.
 * @returns {{t: (key: string, values?: object) => string, i18n: object}}
 */
export function useOfflineTranslation() {
  const { t: globalT, i18n } = useTranslation();

  useEffect(() => {
    registerOfflineTranslations(i18n);
  }, [i18n]);

  const t = useCallback(
    (key, values) => {
      const translated = globalT(key, values);
      if (translated && translated !== key) return translated;

      const fallback = OFFLINE_TRANSLATION_KEYS[key];
      if (typeof fallback === "string") return interpolate(fallback, values);

      return translated || key;
    },
    [globalT]
  );

  return useMemo(() => ({ t, i18n }), [t]);
}

export default useOfflineTranslation;
