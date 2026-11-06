/**
 * Channels feature translations (menus, waiter mode, kiosk mode, branding,
 * takeaway).
 *
 * The bundle lives in its own namespace so it never collides with the legacy
 * `translation.json` keys. It is registered on the shared i18next instance
 * when this module is imported, which keeps `src/i18n.js` untouched.
 *
 * `useChannelsTranslation()` falls back to the local English catalogue so the
 * screens never render a raw key.
 */

import { useCallback, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import en from "./en.json";

/** Namespace of this feature area. */
export const CHANNELS_NAMESPACE = "channels";

/** The raw, nested catalogue. */
export const channelsTranslations = { en: { channels: en } };

/**
 * Flatten the nested catalogue into "channels.<path>" keys.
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
export const CHANNELS_TRANSLATION_KEYS = flatten(en, CHANNELS_NAMESPACE, {});

const registered = new WeakSet();

/**
 * Merge the channels catalogue into an i18next instance.
 * @param {import("i18next").i18n} i18n
 */
export function registerChannelsTranslations(i18n) {
  if (!i18n || typeof i18n.addResourceBundle !== "function") return;

  const apply = () => {
    for (const [lng, bundle] of Object.entries(channelsTranslations)) {
      i18n.addResourceBundle(lng, "translation", bundle, true, false);
      i18n.addResourceBundle(lng, CHANNELS_NAMESPACE, en, true, false);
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
 * Translation hook of the channels feature area.
 * @returns {{t: (key: string, values?: object) => string, i18n: object}}
 */
export function useChannelsTranslation() {
  const { t: globalT, i18n } = useTranslation();

  useEffect(() => {
    registerChannelsTranslations(i18n);
  }, [i18n]);

  const t = useCallback(
    (key, values) => {
      const translated = globalT(key, values);
      if (translated && translated !== key) return translated;

      const fallback = CHANNELS_TRANSLATION_KEYS[key];
      if (typeof fallback === "string") return interpolate(fallback, values);

      return translated || key;
    },
    [globalT]
  );

  return useMemo(() => ({ t, i18n }), [t, i18n]);
}

export default useChannelsTranslation;
