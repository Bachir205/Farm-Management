import { useTranslation } from "react-i18next";

import { setLanguage } from "@/lib/i18n";
import { fallbackLanguage, isSupportedLanguage, languageNames, supportedLanguages } from "@/lib/i18n/language";
import { Button } from "@/lib/ui";

// With two languages, the button names the other one, in that language.
// Someone who cannot read the screen still recognises their own language.
export function LanguagePill() {
  const { i18n } = useTranslation();
  const current = isSupportedLanguage(i18n.language) ? i18n.language : fallbackLanguage;
  const other = supportedLanguages.find((language) => language !== current) ?? fallbackLanguage;

  return (
    <Button variant="soft" size="small" icon="globe" label={languageNames[other]} onPress={() => setLanguage(other)} />
  );
}
