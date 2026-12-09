import { useAppStore } from '../app/stores/useAppStore';
import type { Locale } from '../core/types';
import { en } from './en';
import { zhTW, type TranslationDictionary } from './zh-TW';

const dictionaries: Record<Locale, TranslationDictionary> = {
  'zh-TW': zhTW,
  en,
};

export function getDictionary(locale: Locale): TranslationDictionary {
  return dictionaries[locale];
}

export function useI18n() {
  const locale = useAppStore((s) => s.locale);
  const setLocale = useAppStore((s) => s.setLocale);
  const toggleLocale = useAppStore((s) => s.toggleLocale);

  return {
    locale,
    setLocale,
    toggleLocale,
    t: dictionaries[locale],
  };
}
