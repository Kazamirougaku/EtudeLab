import type { Locale } from '../core/types';

/**
 * Detect initial locale from browser language preferences.
 * Chinese locales (zh, zh-TW, zh-HK, zh-CN, zh-Hant, etc.) default to 'zh-TW';
 * all other locales default to 'en'.
 */
export function detectInitialLocale(
  languageInput?: string | readonly string[] | null,
): Locale {
  if (languageInput !== undefined) {
    const list = Array.isArray(languageInput)
      ? languageInput
      : typeof languageInput === 'string' && languageInput.length > 0
        ? [languageInput]
        : [];
    for (const lang of list) {
      if (typeof lang === 'string' && lang.trim().toLowerCase().startsWith('zh')) {
        return 'zh-TW';
      }
    }
    return 'en';
  }

  if (typeof navigator !== 'undefined') {
    const candidates: string[] = [];
    if (Array.isArray(navigator.languages) && navigator.languages.length > 0) {
      candidates.push(...navigator.languages);
    } else if (typeof navigator.language === 'string') {
      candidates.push(navigator.language);
    }
    if (candidates.length > 0) {
      return detectInitialLocale(candidates);
    }
  }

  return 'en';
}
