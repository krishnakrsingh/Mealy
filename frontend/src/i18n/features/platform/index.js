/**
 * Platform feature translations (setup wizard, storage usage, support desk,
 * announcements, agency, security alerts, client errors, two factor
 * authentication, support access and the account switcher).
 *
 * The bundle follows the pattern of the other feature areas: it is merged into
 * the default "translation" namespace under the `platform` key, so
 * `t("platform.support.title")` works with a plain `useTranslation()`, and
 * `usePlatformTranslation()` falls back to the local English catalogue so a
 * screen never renders a raw key.
 */

import { useCallback, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import en from "./en.json";

/** Namespace of this feature area. */
export const PLATFORM_NAMESPACE = "platform";

/** The raw, nested catalogue. */
export const platformTranslations = { en: { platform: en } };

/**
 * Flatten the nested catalogue into "platform.<path>" keys.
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
export const PLATFORM_TRANSLATION_KEYS = flatten(en, PLATFORM_NAMESPACE, {});

/** Instances the bundle was already wired to. */
const registered = new WeakSet();

/**
 * Merge the platform catalogue into an i18next instance.
 *
 * @param {import("i18next").i18n} i18n
 */
export function registerPlatformTranslations(i18n) {
  if (!i18n || typeof i18n.addResourceBundle !== "function") return;

  const apply = () => {
    for (const [lng, bundle] of Object.entries(platformTranslations)) {
      i18n.addResourceBundle(lng, "translation", bundle, true, false);
      i18n.addResourceBundle(lng, PLATFORM_NAMESPACE, en, true, false);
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
 * Translation hook of the platform feature area.
 * @returns {{t: (key: string, values?: object) => string, i18n: object}}
 */
export function usePlatformTranslation() {
  const { t: globalT, i18n } = useTranslation();

  useEffect(() => {
    registerPlatformTranslations(i18n);
  }, [i18n]);

  const t = useCallback(
    (key, values) => {
      const translated = globalT(key, values);
      if (translated && translated !== key) return translated;

      // Feature screens call t("storage.setQuota") / t("common.save") with
      // unprefixed paths; the local catalogue is keyed "platform.<path>".
      const fallback =
        PLATFORM_TRANSLATION_KEYS[key] ??
        PLATFORM_TRANSLATION_KEYS[`${PLATFORM_NAMESPACE}.${key}`];
      if (typeof fallback === "string") return interpolate(fallback, values);

      return translated || key;
    },
    [globalT]
  );

  return useMemo(() => ({ t, i18n }), [t, i18n]);
}

export default usePlatformTranslation;
