import { resolveEffectiveTonic } from '../tuning';
import {
  normalizePitchClass,
  type KeyMarker,
  type MidiTrackInfo,
  type NoteEvent,
  type NoteSequence,
  type TuningConfig,
} from '../types';

export const MIDI_SPEED_MIN = 0.5;
export const MIDI_SPEED_MAX = 3.0;

// Krumhansl-Schmuckler cognitive pitch-class key profiles (C = index 0)
const KS_MAJOR_PROFILE = [
  6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88,
] as const;

const KS_MINOR_PROFILE = [
  6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17,
] as const;

const MELODY_NAME_REGEX =
  /melody|lead|vocal|voice|flute|solo|violin|soprano|oboe|clarinet|main|theme|主旋律|旋律|長笛/i;

export interface KeyEstimate {
  tonicPitchClass: number;
  mode: 'major' | 'minor';
  correlation: number;
}

/**
 * Computes Pearson correlation coefficient between two 12-element vectors.
 */
function pearsonCorrelation12(x: readonly number[], y: readonly number[]): number {
  let meanX = 0;
  let meanY = 0;
  for (let i = 0; i < 12; i++) {
    meanX += x[i];
    meanY += y[i];
  }
  meanX /= 12;
  meanY /= 12;

  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < 12; i++) {
    const dx = x[i] - meanX;
    const dy = y[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }

  const denom = Math.sqrt(denX * denY);
  return denom > 1e-12 ? num / denom : 0;
}

/**
 * Computes pitch-class duration weights for a slice of NoteEvents.
 * If notes overlap simultaneously (occasional chords), prioritizes the top note
 * while still accumulating duration weight cleanly.
 */
export function buildPitchClassWeights(notes: readonly NoteEvent[]): number[] {
  const weights = new Array<number>(12).fill(0);
  if (notes.length === 0) return weights;

  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    const pc = normalizePitchClass(n.midi);
    const durWeight = Math.max(0.1, n.durationSec);
    // Slightly emphasize highest notes when simultaneous notes exist
    const isTopInChord = !notes.some(
      (other) =>
        other !== n &&
        Math.abs(other.startSec - n.startSec) < 0.03 &&
        other.midi > n.midi,
    );
    weights[pc] += durWeight * (isTopInChord ? 1.25 : 0.75);
  }
  return weights;
}

/**
 * Evaluates all 24 keys (12 major + 12 minor) against pitch-class duration weights
 * using the Krumhansl-Schmuckler algorithm.
 */
export function estimateKeyFromNotes(notes: readonly NoteEvent[]): KeyEstimate {
  const weights = buildPitchClassWeights(notes);
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  if (totalWeight <= 0) {
    return { tonicPitchClass: 0, mode: 'major', correlation: 0 };
  }

  let best: KeyEstimate = {
    tonicPitchClass: 0,
    mode: 'major',
    correlation: Number.NEGATIVE_INFINITY,
  };

  for (let tonic = 0; tonic < 12; tonic++) {
    const rotated = new Array<number>(12);
    for (let i = 0; i < 12; i++) {
      rotated[i] = weights[(i + tonic) % 12];
    }

    const rMaj = pearsonCorrelation12(rotated, KS_MAJOR_PROFILE);
    if (rMaj > best.correlation) {
      best = { tonicPitchClass: tonic, mode: 'major', correlation: rMaj };
    }

    const rMin = pearsonCorrelation12(rotated, KS_MINOR_PROFILE);
    if (rMin > best.correlation) {
      best = { tonicPitchClass: tonic, mode: 'minor', correlation: rMin };
    }
  }

  return best;
}

/**
 * Correlation of a specific key (tonic, mode) on given notes.
 */
function correlationForKey(
  notes: readonly NoteEvent[],
  tonicPitchClass: number,
  mode: 'major' | 'minor',
): number {
  const weights = buildPitchClassWeights(notes);
  const rotated = new Array<number>(12);
  for (let i = 0; i < 12; i++) {
    rotated[i] = weights[(i + normalizePitchClass(tonicPitchClass)) % 12];
  }
  return pearsonCorrelation12(
    rotated,
    mode === 'major' ? KS_MAJOR_PROFILE : KS_MINOR_PROFILE,
  );
}

/**
 * Full-song offline sliding-window Krumhansl-Schmuckler key scan (SPEC v1.1.0 §5G).
 * Detects initial key at measure 0 and significant modulations across measures.
 */
export function scanKeyMarkers(notes: readonly NoteEvent[]): KeyMarker[] {
  if (notes.length === 0) {
    return [{ measureIndex: 0, startSec: 0, tonicPitchClass: 0, mode: 'major' }];
  }

  const sorted = [...notes].sort((a, b) => a.startSec - b.startSec);
  const maxMeasure = sorted.reduce((m, n) => Math.max(m, n.measureIndex), 0);

  // Short pieces (< 4 measures): single overall key marker
  if (maxMeasure < 4) {
    const overall = estimateKeyFromNotes(sorted);
    return [
      {
        measureIndex: 0,
        startSec: 0,
        tonicPitchClass: overall.tonicPitchClass,
        mode: overall.mode,
      },
    ];
  }

  // Group notes by measureIndex
  const byMeasure = new Map<number, NoteEvent[]>();
  const measureStartSec = new Map<number, number>();
  for (const n of sorted) {
    const list = byMeasure.get(n.measureIndex) ?? [];
    list.push(n);
    byMeasure.set(n.measureIndex, list);
    if (!measureStartSec.has(n.measureIndex)) {
      measureStartSec.set(n.measureIndex, n.startSec);
    }
  }

  const windowSize = 4;
  const collectWindow = (startM: number, len: number): NoteEvent[] => {
    const res: NoteEvent[] = [];
    for (let m = startM; m < startM + len && m <= maxMeasure; m++) {
      const list = byMeasure.get(m);
      if (list) res.push(...list);
    }
    return res;
  };

  // Opening key from first window
  const openingWindow = collectWindow(0, windowSize);
  const openingEst = estimateKeyFromNotes(openingWindow.length > 0 ? openingWindow : sorted);

  const markers: KeyMarker[] = [
    {
      measureIndex: 0,
      startSec: 0,
      tonicPitchClass: openingEst.tonicPitchClass,
      mode: openingEst.mode,
    },
  ];

  let activeTonic = openingEst.tonicPitchClass;
  let activeMode = openingEst.mode;

  // Slide measure by measure to detect sustained modulations
  for (let m = 2; m <= maxMeasure - 1; m++) {
    const winNotes = collectWindow(m, Math.min(windowSize, maxMeasure - m + 1));
    if (winNotes.length < 4) continue;

    const est = estimateKeyFromNotes(winNotes);
    if (est.tonicPitchClass === activeTonic && est.mode === activeMode) {
      continue;
    }

    const currentCorr = correlationForKey(winNotes, activeTonic, activeMode);
    // Require clear correlation advantage & strong confidence to avoid passing-note false triggers
    if (est.correlation >= 0.62 && est.correlation - currentCorr >= 0.14) {
      // Confirm with the single bar m itself (so marker lands right on the modulation bar)
      const barNotes = byMeasure.get(m) ?? [];
      const barNewCorr = barNotes.length > 0 ? correlationForKey(barNotes, est.tonicPitchClass, est.mode) : est.correlation;
      const barOldCorr = barNotes.length > 0 ? correlationForKey(barNotes, activeTonic, activeMode) : currentCorr;

      if (barNewCorr >= barOldCorr) {
        activeTonic = est.tonicPitchClass;
        activeMode = est.mode;
        markers.push({
          measureIndex: m,
          startSec: measureStartSec.get(m) ?? winNotes[0].startSec,
          tonicPitchClass: activeTonic,
          mode: activeMode,
        });
      }
    }
  }

  return markers;
}

/**
 * Auto-selects the best melody track from a multi-track MIDI file (Resolution #8a).
 */
export function detectMelodyTrackIndex(
  tracks: readonly MidiTrackInfo[],
  trackNotesList: readonly (readonly NoteEvent[])[],
): number {
  const nonEmptyIndices = tracks
    .map((tr, idx) => ({ tr, idx }))
    .filter(({ tr }) => tr.noteCount > 0);

  if (nonEmptyIndices.length === 0) return 0;

  const melodicCandidates = nonEmptyIndices.filter(({ tr }) => !tr.isPercussion);
  const pool = melodicCandidates.length > 0 ? melodicCandidates : nonEmptyIndices;
  if (pool.length === 1) return pool[0].idx;

  let bestIdx = pool[0].idx;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (const { tr, idx } of pool) {
    const notes = trackNotesList[idx] ?? [];
    if (notes.length === 0) continue;

    // 1. Name heuristic
    const nameBonus =
      MELODY_NAME_REGEX.test(tr.name) || MELODY_NAME_REGEX.test(tr.instrumentName) ? 2.2 : 0;

    // 2. Average pitch (melodies usually sit in middle-to-upper register C4~C6 = 60~84)
    const avgMidi = notes.reduce((sum, n) => sum + n.midi, 0) / notes.length;
    const pitchScore = avgMidi >= 58 && avgMidi <= 88 ? 1.5 + (avgMidi - 58) / 30 : 0.4;

    // 3. Monophony score (fraction of notes that don't start simultaneously with another note)
    let soloStarts = 0;
    for (let i = 0; i < notes.length; i++) {
      const prevSame = i > 0 && Math.abs(notes[i].startSec - notes[i - 1].startSec) < 0.025;
      const nextSame =
        i + 1 < notes.length && Math.abs(notes[i + 1].startSec - notes[i].startSec) < 0.025;
      if (!prevSame && !nextSame) soloStarts++;
    }
    const monophonyRatio = soloStarts / notes.length;

    // 4. Meaningful note count (avoid sparse 2-note cue tracks)
    const densityScore = Math.min(1.5, Math.log10(notes.length + 1));

    const totalScore = nameBonus + pitchScore + monophonyRatio * 2.0 + densityScore;
    if (totalScore > bestScore) {
      bestScore = totalScore;
      bestIdx = idx;
    }
  }

  return bestIdx;
}

/**
 * Returns the active KeyMarker governing `measureIndex`, shifted by `transposeSemitones` (Resolution #8b).
 */
export function getActiveKeyMarker(
  keyMarkers: readonly KeyMarker[],
  measureIndex: number,
  transposeSemitones = 0,
): KeyMarker {
  let chosen: KeyMarker = keyMarkers[0] ?? {
    measureIndex: 0,
    startSec: 0,
    tonicPitchClass: 0,
    mode: 'major',
  };

  for (let i = 0; i < keyMarkers.length; i++) {
    if (keyMarkers[i].measureIndex <= measureIndex) {
      chosen = keyMarkers[i];
    } else {
      break;
    }
  }

  return {
    ...chosen,
    tonicPitchClass: normalizePitchClass(chosen.tonicPitchClass + transposeSemitones),
  };
}

/**
 * Resolves the effective TuningConfig for a note at `measureIndex`.
 * - When `dynamicJustIntonation` is true: uses 5-limit Just Intonation with the active
 *   KeyMarker's tonic (shifted by transposeSemitones, mapping minor -> Relative Major per SPEC §5A).
 * - Otherwise: uses the user's static global TuningConfig.
 */
export function resolveMidiNoteTuning(
  measureIndex: number,
  baseTuning: TuningConfig,
  dynamicJustIntonation: boolean,
  keyMarkers: readonly KeyMarker[],
  transposeSemitones: number,
): TuningConfig {
  if (!dynamicJustIntonation) {
    return baseTuning;
  }

  const activeMarker = getActiveKeyMarker(keyMarkers, measureIndex, transposeSemitones);
  const effectiveMajorTonic = resolveEffectiveTonic(
    activeMarker.tonicPitchClass,
    activeMarker.mode,
  );

  return {
    temperament: 'just-intonation',
    a4Hz: baseTuning.a4Hz,
    tonicPitchClass: effectiveMajorTonic,
  };
}

/**
 * Generates a built-in 8-measure modulating demo melody (Bars 1-4: C Major, Bars 5-8: D Major)
 * so users can immediately audition Dynamic Just Intonation, Flute/Piano voices & Jianpu display.
 */
export function createDemoModulationSequence(): NoteSequence {
  const bpm = 100;
  const beatSec = 60 / bpm;

  // Bars 0-3: C Major arpeggio & melody; Bars 4-7: modulates cleanly to D Major
  const pattern: readonly [number, number, number][] = [
    // [midi, startBeat, durationBeats]
    // Bar 0 (C Major)
    [60, 0, 1], [64, 1, 1], [67, 2, 1], [72, 3, 1],
    // Bar 1
    [71, 4, 1], [69, 5, 1], [67, 6, 2],
    // Bar 2
    [65, 8, 1], [64, 9, 1], [62, 10, 1], [64, 11, 1],
    // Bar 3
    [67, 12, 1.5], [64, 13.5, 0.5], [60, 14, 2],
    // Bar 4 (Modulation to D Major!)
    [62, 16, 1], [66, 17, 1], [69, 18, 1], [74, 19, 1],
    // Bar 5
    [73, 20, 1], [71, 21, 1], [69, 22, 2],
    // Bar 6
    [67, 24, 1], [66, 25, 1], [64, 26, 1], [66, 27, 1],
    // Bar 7
    [69, 28, 1.5], [66, 29.5, 0.5], [62, 30, 2],
  ];

  const notes: NoteEvent[] = pattern.map(([midi, startBeat, durBeats]) => ({
    midi,
    startSec: startBeat * beatSec,
    durationSec: durBeats * beatSec * 0.92,
    velocity: 0.78,
    measureIndex: Math.floor(startBeat / 4),
  }));

  const keyMarkers = scanKeyMarkers(notes);

  return {
    name: 'Demo: C Major → D Major (Dynamic JI)',
    bpm,
    selectedTrackIndex: 0,
    tracks: [
      {
        index: 0,
        name: 'Flute Melody',
        instrumentName: 'flute',
        channel: 0,
        isPercussion: false,
        noteCount: notes.length,
      },
    ],
    notes,
    keyMarkers,
  };
}
