const LANGUAGE_KEY = "RESTRO__LANG";

// Keep in sync with config/languages.jsx and i18n.js FEATURE_LANGUAGES.
const SUPPORTED_LANGUAGES = ["ar", "en", "fr", "hi", "ja", "ko", "es"];

export function getLanguage() {
    const lang = localStorage.getItem(LANGUAGE_KEY);
    return SUPPORTED_LANGUAGES.includes(lang) ? lang : null;
}

export function setLanguage(lang) {
    localStorage.setItem(LANGUAGE_KEY, lang);
}