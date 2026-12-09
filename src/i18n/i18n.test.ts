import { describe, expect, it } from 'vitest';
import { detectInitialLocale } from './detectLocale';
import { en } from './en';
import { zhTW } from './zh-TW';

function collectEntries(obj: Record<string, unknown>, prefix = ''): Array<[string, string]> {
  const entries: Array<[string, string]> = [];
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      entries.push(...collectEntries(v as Record<string, unknown>, full));
    } else {
      entries.push([full, String(v ?? '')]);
    }
  }
  return entries.sort((a, b) => a[0].localeCompare(b[0]));
}

describe('i18n dictionaries and locale detection', () => {
  it('en dictionary has identical key set to zhTW and all leaf strings are valid', () => {
    const zhEntries = collectEntries(zhTW);
    const enEntries = collectEntries(en);
    expect(enEntries.map(([k]) => k)).toEqual(zhEntries.map(([k]) => k));
    expect(zhEntries.length).toBeGreaterThan(80);
    // All zh-TW entries must be non-empty; en allows intentional empty suffix (e.g. midi.measureSuffix)
    for (const [, val] of zhEntries) {
      expect(val.trim().length).toBeGreaterThan(0);
    }
    for (const [k, val] of enEntries) {
      if (k === 'midi.measureSuffix') continue;
      expect(val.trim().length).toBeGreaterThan(0);
    }
  });

  it('detects zh-TW for Chinese navigator languages and en for others', () => {
    expect(detectInitialLocale('zh-TW')).toBe('zh-TW');
    expect(detectInitialLocale('zh-HK')).toBe('zh-TW');
    expect(detectInitialLocale('zh-Hant-TW')).toBe('zh-TW');
    expect(detectInitialLocale('zh-CN')).toBe('zh-TW');
    expect(detectInitialLocale(['en-US', 'zh-TW'])).toBe('zh-TW');
    expect(detectInitialLocale('en-US')).toBe('en');
    expect(detectInitialLocale('ja-JP')).toBe('en');
    expect(detectInitialLocale([])).toBe('en');
  });
});
