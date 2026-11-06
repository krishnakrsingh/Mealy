/**
 * Core feature translations (outlets, roles, feature flags, staff invites,
 * audit trail).
 *
 * The application loads its translations through the i18next http backend
 * (`public/locales/<lng>/translation.json`). This feature ships its own
 * bundle so the screens stay self contained:
 *
 *   - `coreTranslations` / `registerCoreTranslations(i18n)` follow the same
 *     pattern as the other feature areas — the bundle is merged into the
 *     default "translation" namespace under the `core` key, so
 *     `t("core.outlets.title")` works with a plain `useTranslation()`.
 *   - `useCoreTranslation()` additionally falls back to the local English
 *     catalogue, so the screens never render a raw key even when the bundle
 *     has not been registered yet.
 */

import { useCallback, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import en from "./en.json";

/** Namespace of this feature area. */
export const CORE_NAMESPACE = "core";

/** The raw, nested catalogue. */
export const coreTranslations = { en: { core: en } };

/**
 * Flatten the nested catalogue into "core.<path>" keys.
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
export const CORE_TRANSLATION_KEYS = flatten(en, CORE_NAMESPACE, {});

/** Instances the bundle was already wired to. */
const registered = new WeakSet();

/**
 * Merge the core catalogue into an i18next instance.
 *
 * The bundle is re-applied whenever the resources are (re)loaded, because a
 * backend load replaces the namespace bundle.
 *
 * @param {import("i18next").i18n} i18n
 */
export function registerCoreTranslations(i18n) {
  if (!i18n || typeof i18n.addResourceBundle !== "function") return;

  const apply = () => {
    for (const [lng, bundle] of Object.entries(coreTranslations)) {
      i18n.addResourceBundle(lng, "translation", bundle, true, false);
      i18n.addResourceBundle(lng, CORE_NAMESPACE, en, true, false);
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
 * Translation hook of the core feature area.
 * @returns {{t: (key: string, values?: object) => string, i18n: object}}
 */
export function useCoreTranslation() {
  const { t: globalT, i18n } = useTranslation();

  useEffect(() => {
    registerCoreTranslations(i18n);
  }, [i18n]);

  const t = useCallback(
    (key, values) => {
      const translated = globalT(key, values);
      if (translated && translated !== key) return translated;

      const fallback = CORE_TRANSLATION_KEYS[key];
      if (typeof fallback === "string") return interpolate(fallback, values);

      return translated || key;
    },
    [globalT]
  );

  return useMemo(() => ({ t, i18n }), [t, i18n]);
}

export default useCoreTranslation;
