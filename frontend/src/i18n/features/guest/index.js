/**
 * Guest i18n namespace.
 *
 * The main application loads its translations through the i18next http backend
 * (`public/locales/<lng>/translation.json`). The guest experience keeps its
 * own namespace so the screens stay self contained — importing this module
 * registers the namespace with the shared i18next instance.
 */

import i18n from "../../../i18n.js";
import en from "./en.json";

export const GUEST_NS = "guest";

const bundles = {
  en: en,
};

for (const [lng, bundle] of Object.entries(bundles)) {
  if (!i18n.hasResourceBundle(lng, GUEST_NS)) {
    i18n.addResourceBundle(lng, GUEST_NS, bundle, true, true);
  }
}

export default i18n;
