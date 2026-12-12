// Provides localStorage on a phone. A browser already has it.
import "expo-sqlite/localStorage/install";

import { isSupportedLanguage, type Language } from "./language";

// The language the user picked in the app. Until they pick one, the app
// follows the phone.
const storageKey = "farm.language";

export function readChosenLanguage(): Language | null {
  try {
    const stored = localStorage.getItem(storageKey);
    return isSupportedLanguage(stored) ? stored : null;
  } catch {
    return null;
  }
}

export function rememberChosenLanguage(language: Language) {
  try {
    localStorage.setItem(storageKey, language);
  } catch {
    // Storage is full or closed: the choice lasts until the app is closed.
  }
}
