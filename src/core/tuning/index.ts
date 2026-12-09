import {
  FIXED_C_TEMPERAMENTS,
  clampA4Hz,
  normalizePitchClass,
  type TemperamentId,
  type TuningConfig,
} from '../types';

const RATIO_TO_CENTS = (ratio: number): number => 1200 * Math.log2(ratio);

// Fundamental acoustic constants (exact mathematical values)
const PURE_FIFTH_CENTS = RATIO_TO_CENTS(3 / 2); // 701.955000865...
const PYTHAGOREAN_COMMA_CENTS = RATIO_TO_CENTS(531441 / 524288); // 23.460010384...
const SYNTONIC_COMMA_CENTS = RATIO_TO_CENTS(81 / 80); // 21.506289596...
const SCHISMA_CENTS = PYTHAGOREAN_COMMA_CENTS - SYNTONIC_COMMA_CENTS; // 1.953720788...

function wrapCents(cents: number): number {
  return ((cents % 1200) + 1200) % 1200;
}

// 1. 12-TET: fixed 100 cents per semitone
const TET_12_CENTS: readonly number[] = [
  0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 1100,
];

// 2. 5-limit Just Intonation major ratios relative to tonic (SPEC v1.1.0 §5A)
export const JUST_INTONATION_RATIOS: readonly number[] = [
  1 / 1,
  16 / 15,
  9 / 8,
  6 / 5,
  5 / 4,
  4 / 3,
  45 / 32,
  3 / 2,
  8 / 5,
  5 / 3,
  9 / 5,
  15 / 8,
];

const JUST_INTONATION_CENTS: readonly number[] = JUST_INTONATION_RATIOS.map(RATIO_TO_CENTS);

// 3. Pythagorean tuning relative to tonic (-5 to +6 pure fifths)
const PYTHAGOREAN_RATIOS: readonly number[] = [
  1 / 1,
  256 / 243,
  9 / 8,
  32 / 27,
  81 / 64,
  4 / 3,
  729 / 512,
  3 / 2,
  128 / 81,
  27 / 16,
  16 / 9,
  243 / 128,
];

const PYTHAGOREAN_CENTS: readonly number[] = PYTHAGOREAN_RATIOS.map(RATIO_TO_CENTS);

// 4a. Werckmeister III (1691) — fixed to C
// Narrowed fifths by 1/4 Pythagorean comma: C-G, G-D, D-A, B-F#; all others pure.
const WERCKMEISTER_3_CENTS: readonly number[] = (() => {
  const t5 = PURE_FIFTH_CENTS - PYTHAGOREAN_COMMA_CENTS / 4;
  const p5 = PURE_FIFTH_CENTS;
  const c = 0;
  const g = wrapCents(c + t5);
  const d = wrapCents(g + t5);
  const a = wrapCents(d + t5);
  const e = wrapCents(a + p5);
  const b = wrapCents(e + p5);
  const fs = wrapCents(b + t5);
  const cs = wrapCents(fs + p5);
  const gs = wrapCents(cs + p5);
  const eb = wrapCents(gs + p5);
  const bb = wrapCents(eb + p5);
  const f = wrapCents(bb + p5);
  return [c, cs, d, eb, e, f, fs, g, gs, a, bb, b];
})();

// 4b. Vallotti (1754) — fixed to C
// 6 diatonic fifths F-C-G-D-A-E-B narrowed by 1/6 Pythagorean comma; 6 chromatic fifths pure.
const VALLOTTI_CENTS: readonly number[] = (() => {
  const t5 = PURE_FIFTH_CENTS - PYTHAGOREAN_COMMA_CENTS / 6;
  const p5 = PURE_FIFTH_CENTS;
  const c = 0;
  const g = wrapCents(c + t5);
  const d = wrapCents(g + t5);
  const a = wrapCents(d + t5);
  const e = wrapCents(a + t5);
  const b = wrapCents(e + t5);
  const fs = wrapCents(b + p5);
  const cs = wrapCents(fs + p5);
  const gs = wrapCents(cs + p5);
  const eb = wrapCents(gs + p5);
  const bb = wrapCents(eb + p5);
  const f = wrapCents(bb + p5);
  return [c, cs, d, eb, e, f, fs, g, gs, a, bb, b];
})();

// 4c. Kirnberger III (1779) — fixed to C
// C-G-D-A-E narrowed by 1/4 syntonic comma (pure 5:4 C-E), F#-C# narrowed by schisma; others pure.
const KIRNBERGER_3_CENTS: readonly number[] = (() => {
  const t5 = PURE_FIFTH_CENTS - SYNTONIC_COMMA_CENTS / 4;
  const p5 = PURE_FIFTH_CENTS;
  const c = 0;
  const g = wrapCents(c + t5);
  const d = wrapCents(g + t5);
  const a = wrapCents(d + t5);
  const e = wrapCents(a + t5);
  const b = wrapCents(e + p5);
  const fs = wrapCents(b + p5);
  const cs = wrapCents(fs + (p5 - SCHISMA_CENTS));
  const gs = wrapCents(cs + p5);
  const eb = wrapCents(gs + p5);
  const bb = wrapCents(eb + p5);
  const f = wrapCents(bb + p5);
  return [c, cs, d, eb, e, f, fs, g, gs, a, bb, b];
})();

// 5. Quarter-Comma Meantone — fixed to C
// Spans Eb (-3 fifths) to G# (+8 fifths) with 1/4-syntonic-comma fifths (pure 5:4 major thirds).
const MEANTONE_QUARTER_CENTS: readonly number[] = (() => {
  const m5 = PURE_FIFTH_CENTS - SYNTONIC_COMMA_CENTS / 4; // 1200 * log2(5^(1/4))
  const c = 0;
  const g = wrapCents(c + m5);
  const d = wrapCents(c + 2 * m5);
  const a = wrapCents(c + 3 * m5);
  const e = wrapCents(c + 4 * m5);
  const b = wrapCents(c + 5 * m5);
  const fs = wrapCents(c + 6 * m5);
  const cs = wrapCents(c + 7 * m5);
  const gs = wrapCents(c + 8 * m5);
  const f = wrapCents(c - m5);
  const bb = wrapCents(c - 2 * m5);
  const eb = wrapCents(c - 3 * m5);
  return [c, cs, d, eb, e, f, fs, g, gs, a, bb, b];
})();

/**
 * Resolves effective major tonic for Just Intonation when given a mode.
 * Minor keys map to their Relative Major (+3 semitones, e.g. A minor -> C major).
 */
export function resolveEffectiveTonic(
  tonicPitchClass: number,
  mode: 'major' | 'minor' = 'major',
): number {
  const normalized = normalizePitchClass(tonicPitchClass);
  return mode === 'minor' ? normalizePitchClass(normalized + 3) : normalized;
}

/**
 * Returns the ordered 12-tone cents table [C, C#, D, ..., B] in [0, 1200)
 * where index 0 (C) is always 0.0 cents.
 *
 * - 12-TET: fixed 100c steps
 * - Just Intonation & Pythagorean: shifted to tonicPitchClass
 * - Baroque 3 & Quarter-Comma Meantone: fixed to historical C orientation
 */
export function getPitchClassCentsTable(
  temperament: TemperamentId,
  tonicPitchClass = 0,
): readonly number[] {
  switch (temperament) {
    case '12-tet':
      return TET_12_CENTS;
    case 'werckmeister-3':
      return WERCKMEISTER_3_CENTS;
    case 'vallotti':
      return VALLOTTI_CENTS;
    case 'kirnberger-3':
      return KIRNBERGER_3_CENTS;
    case 'meantone-quarter':
      return MEANTONE_QUARTER_CENTS;
    case 'just-intonation':
    case 'pythagorean': {
      const baseTable =
        temperament === 'just-intonation' ? JUST_INTONATION_CENTS : PYTHAGOREAN_CENTS;
      const tonic = normalizePitchClass(tonicPitchClass);
      if (tonic === 0) return baseTable;
      const cOffsetFromTonic = baseTable[(12 - tonic) % 12];
      return Array.from({ length: 12 }, (_, pc) => {
        const degree = (pc - tonic + 12) % 12;
        return pc === 0 ? 0 : wrapCents(baseTable[degree] - cOffsetFromTonic);
      });
    }
  }
}

/**
 * Computes exact cents of a MIDI note relative to A4 (MIDI 69).
 * Guaranteed: midiToCentsRelativeToA4(69, anyConfig) === 0.
 */
export function midiToCentsRelativeToA4(midi: number, config: TuningConfig): number {
  const table = getPitchClassCentsTable(config.temperament, config.tonicPitchClass);
  const pc = normalizePitchClass(midi);
  const octaveIndex = Math.floor(midi / 12); // C4 (60) -> 5, A4 (69) -> 5, C5 (72) -> 6
  const a4OctaveIndex = 5;
  const a4CentsInOctave = table[9];
  return (octaveIndex - a4OctaveIndex) * 1200 + (table[pc] - a4CentsInOctave);
}

/**
 * Computes exact frequency (Hz) of a MIDI note strictly anchored at A4 = config.a4Hz.
 */
export function midiToFrequencyHz(midi: number, config: TuningConfig): number {
  const a4 = clampA4Hz(config.a4Hz);
  const centsRelA4 = midiToCentsRelativeToA4(midi, config);
  return a4 * Math.pow(2, centsRelA4 / 1200);
}

/**
 * Converts a frequency (Hz) to continuous floating-point MIDI (12-TET reference anchored at A4).
 * Used for PitchFrame.midiFloat (future vocal piano-roll overlay).
 */
export function frequencyHzToMidiFloat(frequencyHz: number, a4Hz = 440): number {
  if (frequencyHz <= 0) return 0;
  return 69 + 12 * Math.log2(frequencyHz / clampA4Hz(a4Hz));
}

export interface NearestNoteResult {
  nearestMidi: number;
  targetHz: number;
  centsOffset: number;
  lowerBoundCents: number;
  upperBoundCents: number;
}

/**
 * Finds the nearest target note in the current temperament using exact midpoint boundaries
 * between adjacent notes (supports asymmetric intervals in non-12-TET temperaments).
 */
export function findNearestNote(
  frequencyHz: number,
  config: TuningConfig,
): NearestNoteResult {
  const a4 = clampA4Hz(config.a4Hz);
  const inputCentsRelA4 = 1200 * Math.log2(frequencyHz / a4);
  const approxMidi = Math.round(69 + inputCentsRelA4 / 100);

  let bestMidi = approxMidi;
  let bestAbsOffset = Number.POSITIVE_INFINITY;
  let bestOffset = 0;

  for (let candidate = approxMidi - 2; candidate <= approxMidi + 2; candidate++) {
    const candidateCents = midiToCentsRelativeToA4(candidate, config);
    const prevCents = midiToCentsRelativeToA4(candidate - 1, config);
    const nextCents = midiToCentsRelativeToA4(candidate + 1, config);
    const lowerMid = (prevCents + candidateCents) / 2;
    const upperMid = (candidateCents + nextCents) / 2;

    if (inputCentsRelA4 >= lowerMid && inputCentsRelA4 < upperMid) {
      bestMidi = candidate;
      bestOffset = inputCentsRelA4 - candidateCents;
      break;
    }

    const offset = inputCentsRelA4 - candidateCents;
    if (Math.abs(offset) < bestAbsOffset) {
      bestAbsOffset = Math.abs(offset);
      bestMidi = candidate;
      bestOffset = offset;
    }
  }

  const targetCents = midiToCentsRelativeToA4(bestMidi, config);
  const prevCents = midiToCentsRelativeToA4(bestMidi - 1, config);
  const nextCents = midiToCentsRelativeToA4(bestMidi + 1, config);

  return {
    nearestMidi: bestMidi,
    targetHz: a4 * Math.pow(2, targetCents / 1200),
    centsOffset: bestOffset,
    lowerBoundCents: -(targetCents - prevCents) / 2,
    upperBoundCents: (nextCents - targetCents) / 2,
  };
}

/**
 * Calculates total transposition shift in cents for `semitones` (+/-12) + `fineCents` (+/-50).
 *
 * Per SPEC v1.1.0 §5A & §5C:
 * - When `applyTemperament` is false (default in audio player) or temperament is '12-tet':
 *   semitones * 100 + fineCents.
 * - When `applyTemperament` is true:
 *   - Baroque 3 & Meantone: fixed C -> C + semitones
 *   - Just Intonation & Pythagorean: tonicPitchClass -> tonicPitchClass + semitones
 */
export function calculateTransposeCents(
  semitones: number,
  fineCents: number,
  config: TuningConfig,
  applyTemperament = false,
): number {
  const clampedSemitones = Math.max(-12, Math.min(12, Math.trunc(semitones)));
  const clampedFine = Math.max(-50, Math.min(50, fineCents));

  if (!applyTemperament || config.temperament === '12-tet') {
    return clampedSemitones * 100 + clampedFine;
  }

  const baseTonic = FIXED_C_TEMPERAMENTS.has(config.temperament)
    ? 0
    : normalizePitchClass(config.tonicPitchClass);
  const baseMidi = 60 + baseTonic;
  const targetMidi = baseMidi + clampedSemitones;

  const baseCents = midiToCentsRelativeToA4(baseMidi, config);
  const targetCents = midiToCentsRelativeToA4(targetMidi, config);

  return targetCents - baseCents + clampedFine;
}
