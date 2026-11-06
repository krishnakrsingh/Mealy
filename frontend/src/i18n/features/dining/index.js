/**
 * Dining feature translations (floors, tables, reservations, waitlist,
 * loyalty, gift cards, delivery).
 *
 * The bundle lives in its own namespace so it never collides with the legacy
 * `translation.json` keys. It is registered on the shared i18next instance when
 * this module is imported, which keeps `src/i18n.js` untouched.
 *
 * `useDiningTranslation()` falls back to the local English catalogue so the
 * screens never render a raw key.
 */

import { useCallback, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import en from "./en.json";

/** Namespace of this feature area. */
export const DINING_NAMESPACE = "dining";

/** The raw, nested catalogue. */
export const diningTranslations = { en: { dining: en } };

/**
 * Flatten the nested catalogue into "dining.<path>" keys.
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
export const DINING_TRANSLATION_KEYS = flatten(en, DINING_NAMESPACE, {});

const registered = new WeakSet();

/**
 * Merge the dining catalogue into an i18next instance.
 * @param {import("i18next").i18n} i18n
 */
export function registerDiningTranslations(i18n) {
  if (!i18n || typeof i18n.addResourceBundle !== "function") return;

  const apply = () => {
    for (const [lng, bundle] of Object.entries(diningTranslations)) {
      i18n.addResourceBundle(lng, "translation", bundle, true, false);
      i18n.addResourceBundle(lng, DINING_NAMESPACE, en, true, false);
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
 * Translation hook of the dining feature area.
 * @returns {{t: (key: string, values?: object) => string, i18n: object}}
 */
export function useDiningTranslation() {
  const { t: globalT, i18n } = useTranslation();

  useEffect(() => {
    registerDiningTranslations(i18n);
  }, [i18n]);

  const t = useCallback(
    (key, values) => {
      const translated = globalT(key, values);
      if (translated && translated !== key) return translated;

      const fallback = DINING_TRANSLATION_KEYS[key];
      if (typeof fallback === "string") return interpolate(fallback, values);

      return translated || key;
    },
    [globalT]
  );

  return useMemo(() => ({ t, i18n }), [t, i18n]);
}

export default useDiningTranslation;
