import { describe, expect, it } from 'vitest';
import {
  A4_DEFAULT_HZ,
  A4_MAX_HZ,
  A4_MIN_HZ,
  FIXED_C_TEMPERAMENTS,
  TEMPERAMENT_IDS,
  TONIC_DEPENDENT_TEMPERAMENTS,
  clampA4Hz,
  formatPitchClass,
  normalizePitchClass,
} from './types';

describe('core/types helpers', () => {
  it('normalizes pitch classes including negative and overflow values', () => {
    expect(normalizePitchClass(0)).toBe(0);
    expect(normalizePitchClass(12)).toBe(0);
    expect(normalizePitchClass(-1)).toBe(11);
    expect(normalizePitchClass(-14)).toBe(10);
    expect(normalizePitchClass(25)).toBe(1);
  });

  it('clamps A4 reference frequency to [415, 466]', () => {
    expect(clampA4Hz(440)).toBe(440);
    expect(clampA4Hz(400)).toBe(A4_MIN_HZ);
    expect(clampA4Hz(500)).toBe(A4_MAX_HZ);
    expect(clampA4Hz(442.34)).toBe(442.3);
    expect(clampA4Hz(Number.NaN)).toBe(A4_DEFAULT_HZ);
  });

  it('formats pitch classes respecting sharp/flat preference', () => {
    expect(formatPitchClass(1, 'sharp')).toBe('C#');
    expect(formatPitchClass(1, 'flat')).toBe('Db');
    expect(formatPitchClass(10, 'sharp')).toBe('A#');
    expect(formatPitchClass(10, 'flat')).toBe('Bb');
    expect(formatPitchClass(0, 'flat')).toBe('C');
  });

  it('categorizes all 7 temperaments consistently', () => {
    expect(TEMPERAMENT_IDS).toHaveLength(7);
    expect(FIXED_C_TEMPERAMENTS.has('werckmeister-3')).toBe(true);
    expect(FIXED_C_TEMPERAMENTS.has('vallotti')).toBe(true);
    expect(FIXED_C_TEMPERAMENTS.has('kirnberger-3')).toBe(true);
    expect(FIXED_C_TEMPERAMENTS.has('meantone-quarter')).toBe(true);
    expect(TONIC_DEPENDENT_TEMPERAMENTS.has('just-intonation')).toBe(true);
    expect(TONIC_DEPENDENT_TEMPERAMENTS.has('pythagorean')).toBe(true);
    expect(FIXED_C_TEMPERAMENTS.has('12-tet')).toBe(false);
    expect(TONIC_DEPENDENT_TEMPERAMENTS.has('12-tet')).toBe(false);
  });
});
