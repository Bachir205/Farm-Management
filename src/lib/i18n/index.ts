import { getLocales } from "expo-localization";
import { createInstance } from "i18next";
import { initReactI18next } from "react-i18next";

import { readChosenLanguage, rememberChosenLanguage } from "./chosen-language";
import { fallbackLanguage, pickLanguage, type Language } from "./language";
import { en } from "./locales/en";
import { fr } from "./locales/fr";

const i18n = createInstance();

// The texts are bundled with the app, so the setup is immediate and works offline.
i18n.use(initReactI18next).init({
  resources: { en, fr },
  // The user's own choice first, then the phone's language.
  lng: readChosenLanguage() ?? pickLanguage(getLocales().map((locale) => locale.languageCode)),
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

// Switches every screen to the language and keeps the choice on the phone.
export function setLanguage(language: Language) {
  rememberChosenLanguage(language);
  void i18n.changeLanguage(language);
}

export default i18n;
