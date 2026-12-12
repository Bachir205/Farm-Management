import "i18next";

import type { Translations } from "./locales/en";

// Makes t("...") accept only keys that exist in the translation files.
declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "common";
    resources: Translations;
  }
}
