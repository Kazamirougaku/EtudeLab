import {
  formatPitchClass,
  normalizePitchClass,
  type AccidentalPref,
  type JianpuNoteData,
} from '../types';

interface DegreeMapping {
  readonly degree: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  readonly accidental: '' | '#' | 'b';
}

const SHARP_DEGREE_MAP: readonly DegreeMapping[] = [
  { degree: 1, accidental: '' },
  { degree: 1, accidental: '#' },
  { degree: 2, accidental: '' },
  { degree: 2, accidental: '#' },
  { degree: 3, accidental: '' },
  { degree: 4, accidental: '' },
  { degree: 4, accidental: '#' },
  { degree: 5, accidental: '' },
  { degree: 5, accidental: '#' },
  { degree: 6, accidental: '' },
  { degree: 6, accidental: '#' },
  { degree: 7, accidental: '' },
];

const FLAT_DEGREE_MAP: readonly DegreeMapping[] = [
  { degree: 1, accidental: '' },
  { degree: 2, accidental: 'b' },
  { degree: 2, accidental: '' },
  { degree: 3, accidental: 'b' },
  { degree: 3, accidental: '' },
  { degree: 4, accidental: '' },
  { degree: 5, accidental: 'b' },
  { degree: 5, accidental: '' },
  { degree: 6, accidental: 'b' },
  { degree: 6, accidental: '' },
  { degree: 7, accidental: 'b' },
  { degree: 7, accidental: '' },
];

export interface JianpuConversionOptions {
  jianpuKey: number;
  octaveShift: -1 | 0 | 1;
  accidentalPref: AccidentalPref;
}

/**
 * Converts any MIDI note number to movable-do Jianpu notation data.
 *
 * Middle-1 formula (SPEC v1.1.0 §5B.3):
 *   middleDoMidi = 60 (C4) + normalizePitchClass(jianpuKey) + octaveShift * 12
 */
export function midiToJianpu(
  midi: number,
  options: JianpuConversionOptions,
): JianpuNoteData {
  const key = normalizePitchClass(options.jianpuKey);
  const middleDoMidi = 60 + key + options.octaveShift * 12;
  const diff = Math.round(midi) - middleDoMidi;
  const octaveOffset = Math.floor(diff / 12);
  const semitoneInScale = ((diff % 12) + 12) % 12;
  const mapping =
    options.accidentalPref === 'flat'
      ? FLAT_DEGREE_MAP[semitoneInScale]
      : SHARP_DEGREE_MAP[semitoneInScale];

  return {
    degree: mapping.degree,
    accidental: mapping.accidental,
    octaveOffset,
  };
}

/**
 * Formats a MIDI note number into standard scientific pitch notation (e.g., 69 -> "A4", 61 -> "C#4" or "Db4").
 * Respects `accidentalPref` consistently with Jianpu notation (SPEC v1.1.0 §5B.3).
 */
export function midiToLetterName(
  midi: number,
  accidentalPref: AccidentalPref = 'sharp',
): string {
  const rounded = Math.round(midi);
  const pc = normalizePitchClass(rounded);
  const octave = Math.floor(rounded / 12) - 1;
  return `${formatPitchClass(pc, accidentalPref)}${octave}`;
}

export interface InstrumentTransposeResult {
  /** Shortest semitone shift in [-6, +6] to shift backing track from scoreKey to instrumentKey. */
  semitones: number;
  /** Equivalent opposite-octave shift strictly within [-12, +12] (e.g. -2 <-> +10, +1 <-> -11, -6 <-> +6). */
  alternateSemitones: number;
}

/**
 * Computes the shortest semitone shift in [-6, +6] for Scenario A (Accompaniment Transpose Helper).
 *
 * Examples (SPEC v1.1.0 §5B.4):
 * - scoreKey = D (2), instrumentKey = C (0) -> semitones: -2, alternateSemitones: +10
 * - scoreKey = B (11), instrumentKey = C (0) -> semitones: +1, alternateSemitones: -11
 * - scoreKey = F# (6), instrumentKey = C (0) -> semitones: -6, alternateSemitones: +6
 */
export function calculateInstrumentTranspose(
  scoreKey: number,
  instrumentKey: number,
): InstrumentTransposeResult {
  const raw = normalizePitchClass(instrumentKey) - normalizePitchClass(scoreKey);
  let semitones = ((raw % 12) + 12) % 12; // 0..11
  if (semitones >= 6) {
    semitones -= 12; // maps 6..11 -> -6..-1
  }

  let alternateSemitones = 0;
  if (semitones > 0) {
    alternateSemitones = semitones - 12;
  } else if (semitones < 0) {
    alternateSemitones = semitones + 12;
  }

  return { semitones, alternateSemitones };
}

/**
 * Returns the 12 chromatic pitch entries for a given octave (for Drone 12-semitone selector),
 * ordered starting from `jianpuKey` in Jianpu/Dual mode (1, #1/b2, 2, ..., 7) or C..B in Letter mode.
 */
export interface PitchPadItem {
  midi: number;
  pitchClass: number;
  letterName: string;
  jianpu: JianpuNoteData;
  isDiatonic: boolean;
}

const DIATONIC_SEMITONES = new Set([0, 2, 4, 5, 7, 9, 11]);

export function buildChromaticPadItems(
  octave: number,
  options: JianpuConversionOptions,
  orderFromJianpuKey: boolean,
): PitchPadItem[] {
  const key = normalizePitchClass(options.jianpuKey);
  const startMidi = (octave + 1) * 12 + (orderFromJianpuKey ? key : 0);

  return Array.from({ length: 12 }, (_, step) => {
    const midi = startMidi + step;
    const pc = normalizePitchClass(midi);
    const scaleOffset = (pc - key + 12) % 12;
    return {
      midi,
      pitchClass: pc,
      letterName: midiToLetterName(midi, options.accidentalPref),
      jianpu: midiToJianpu(midi, options),
      isDiatonic: orderFromJianpuKey
        ? DIATONIC_SEMITONES.has(step)
        : DIATONIC_SEMITONES.has(scaleOffset),
    };
  });
}
