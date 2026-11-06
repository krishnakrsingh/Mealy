import en from "./en.json";

/**
 * Kitchen feature translations.
 *
 * The app loads its translations from `/locales/<lng>/translation.json` through
 * the i18next http backend. The kitchen feature ships its own namespace file
 * and registers it into the default "translation" namespace so that
 * `t("kitchen.some_key")` keeps working for the existing screens.
 */
export const kitchenTranslations = {
  en: { kitchen: en },
};

/**
 * Register the kitchen translations into an i18next instance.
 *
 * The app loads its translations through the i18next http backend, and a
 * backend load REPLACES the namespace bundle. The kitchen bundle is therefore
 * re-applied whenever the resources are (re)loaded.
 *
 * @param {import("i18next").i18n} i18n
 */
export function registerKitchenTranslations(i18n) {
  if (!i18n || typeof i18n.addResourceBundle !== "function") return;

  const apply = () => {
    for (const [lng, bundle] of Object.entries(kitchenTranslations)) {
      i18n.addResourceBundle(lng, "translation", bundle, true, true);
    }
  };

  if (!i18n.isInitialized) {
    // Screens import this module (and register) before i18n.init runs. Adding
    // a "translation" bundle at that point makes i18next skip the http backend
    // and the base catalogue is never fetched. Merge after the initial load.
    if (typeof i18n.on === "function") i18n.on("initialized", apply);
    return;
  }

  apply();

  if (typeof i18n.on === "function") {
    i18n.on("loaded", apply);
    i18n.on("languageChanged", apply);
  }
}

export default kitchenTranslations;
