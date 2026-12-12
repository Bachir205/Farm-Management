export const supportedLanguages = ["fr", "en"] as const;

export type Language = (typeof supportedLanguages)[number];

// Used when the phone is set to languages the app does not have.
export const fallbackLanguage: Language = "fr";

function isSupported(code: string | null): code is Language {
  return supportedLanguages.includes(code as Language);
}

// The phone lists its languages in order of preference. The app takes the
// first one it supports, and French when it supports none of them.
export function pickLanguage(preferredLanguageCodes: readonly (string | null)[]): Language {
  return preferredLanguageCodes.find(isSupported) ?? fallbackLanguage;
}
