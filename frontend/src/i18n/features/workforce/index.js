/**
 * Workforce i18n namespace.
 *
 * The workforce screens live in their own namespace so they never collide with
 * the legacy `translation.json` keys. The bundle is registered on the shared
 * i18next instance when this module is imported, which keeps `src/i18n.js`
 * (owned by another agent) untouched.
 *
 * Every language falls back to the English bundle until it is translated.
 */

import i18n from "i18next";
import en from "./en.json";

const LANGUAGES = ["en", "hi", "ar", "es", "fr", "ja", "ko"];

LANGUAGES.forEach((lng) => {
  i18n.addResourceBundle(lng, "workforce", en, true, true);
});

export const workforceTranslations = en;
export default en;
