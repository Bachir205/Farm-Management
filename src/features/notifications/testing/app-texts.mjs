// The texts of the app in both languages, for the tests that read what it says.
import { createInstance } from "i18next";

import { en } from "../../../lib/i18n/locales/en.ts";
import { fr } from "../../../lib/i18n/locales/fr.ts";

export const textsIn = createInstance();
await textsIn.init({ resources: { en, fr }, lng: "en", interpolation: { escapeValue: false } });
