import { getLocales } from "expo-localization";
import { createInstance } from "i18next";
import { initReactI18next } from "react-i18next";

import { fallbackLanguage, pickLanguage } from "./language";
import { en } from "./locales/en";
import { fr } from "./locales/fr";

const i18n = createInstance();

// The texts are bundled with the app, so the setup is immediate and works offline.
i18n.use(initReactI18next).init({
  resources: { en, fr },
  lng: pickLanguage(getLocales().map((locale) => locale.languageCode)),
  fallbackLng: fallbackLanguage,
  defaultNS: "common",
  initAsync: false,
  interpolation: {
    // React already escapes what it renders.
    escapeValue: false,
  },
  react: {
    useSuspense: false,
  },
});

export default i18n;
