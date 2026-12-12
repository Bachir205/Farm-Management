export const supportedLanguages = ["fr", "en"] as const;

export type Language = (typeof supportedLanguages)[number];

// Each language under its own name, the way a speaker of it looks for it.
export const languageNames: Record<Language, string> = {
  fr: "Français",
  en: "English",
};

// Used when the phone is set to languages the app does not have.
export const fallbackLanguage: Language = "fr";

export function isSupportedLanguage(code: string | null | undefined): code is Language {
  return supportedLanguages.includes(code as Language);
}

// The phone lists its languages in order of preference. The app takes the
// first one it supports, and French when it supports none of them.
export function pickLanguage(preferredLanguageCodes: readonly (string | null)[]): Language {
  return preferredLanguageCodes.find(isSupportedLanguage) ?? fallbackLanguage;
}
