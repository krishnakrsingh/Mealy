import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import Backend from 'i18next-http-backend';
import { getLanguage } from "./helpers/LocalizationHelper";

/* -------------------------------------------------------------------------
 * The namespaces of the feature areas.
 *
 * Every area ships its own English catalogue. They are registered here, on
 * the shared i18next instance, so that `t()` resolves everywhere:
 *
 *   - `core`, `analytics` and `dining` merge their catalogue into the
 *     default "translation" namespace (under their own key) and expose their
 *     own namespace as well.
 *   - `kitchen` merges its catalogue into the default "translation"
 *     namespace, because the kitchen screens use `t("kitchen.…")`.
 *   - `billing`, `inventory` and `workforce` live in their own namespace and
 *     are used with `useTranslation("billing")` and friends.
 *   - `guest` lives in its own namespace and is used by the QR screens.
 *
 * The http backend replaces the "translation" namespace when it loads, so the
 * areas that live there re-apply their bundle on every load.
 * ---------------------------------------------------------------------- */
import { registerKitchenTranslations } from "./i18n/features/kitchen";
import { registerCoreTranslations } from "./i18n/features/core";
import { registerAnalyticsTranslations } from "./i18n/features/analytics";
import { registerDiningTranslations } from "./i18n/features/dining";
import billingEn from "./i18n/features/billing/en.json";
import inventoryEn from "./i18n/features/inventory/en.json";
import workforceEn from "./i18n/features/workforce/en.json";
import guestEn from "./i18n/features/guest/en.json";

/** The languages the feature catalogues are registered for. */
export const FEATURE_LANGUAGES = ["en", "hi", "ar", "es", "fr", "ja", "ko"];

/**
 * Register a catalogue under its own namespace, for every language.
 *
 * @param {string} namespace
 * @param {object} bundle
 */
export function registerFeatureNamespace(namespace, bundle) {
  FEATURE_LANGUAGES.forEach((lng) => {
    i18n.addResourceBundle(lng, namespace, bundle, true, true);
  });
}

i18n
  .use(initReactI18next) // passes i18n down to react-i18next
  .use(Backend)
  .init({
    lng: getLanguage() || 'en', // default language
    fallbackLng: 'en', // fallback language
    debug: import.meta.env.VITE_I18N_DEBUG === 'true',

    // Load translations from JSON files
    backend: {
      loadPath: '/locales/{{lng}}/translation.json', // path to the JSON files
    },
    
    interpolation: {
      escapeValue: false, // react already escapes values
    },
  }, ()=>{
    i18n.dir();
    document.documentElement.setAttribute('dir', i18n.dir(i18n.language)); // Set direction after init

    /* ---------------------------------------------------------------------
     * The registration of the feature areas.
     *
     * This must run AFTER init: registering a "translation" bundle before the
     * initial load makes i18next believe the namespace is already there and
     * the http backend never fetches the base catalogue.
     * ------------------------------------------------------------------ */
    registerKitchenTranslations(i18n);
    registerCoreTranslations(i18n);
    registerAnalyticsTranslations(i18n);
    registerDiningTranslations(i18n);
  });

i18n.on("languageChanged", (lng) => {
  document.documentElement.setAttribute("dir", i18n.dir(lng));
  document.documentElement.setAttribute("lang", lng);
});

registerFeatureNamespace("billing", billingEn);
registerFeatureNamespace("inventory", inventoryEn);
registerFeatureNamespace("workforce", workforceEn);
registerFeatureNamespace("guest", guestEn);

export default i18n;
