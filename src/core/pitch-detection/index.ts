import { findNearestNote, frequencyHzToMidiFloat } from '../tuning';
import type { InstrumentPresetId, PitchFrame, TuningConfig } from '../types';

export interface InstrumentPresetConfig {
  readonly id: InstrumentPresetId;
  readonly minHz: number;
  readonly maxHz: number;
  readonly minRmsDb: number;
  readonly clarityThreshold: number;
  readonly smoothingAlpha: number;
}

export const INSTRUMENT_PRESETS: Readonly<Record<InstrumentPresetId, InstrumentPresetConfig>> = {
  chromatic: {
    id: 'chromatic',
    minHz: 55,
    maxHz: 4200,
    minRmsDb: -50,
    clarityThreshold: 0.78,
    smoothingAlpha: 0.28,
  },
  flute: {
    id: 'flute',
    minHz: 240,
    maxHz: 2650,
    minRmsDb: -48,
    clarityThreshold: 0.80,
    smoothingAlpha: 0.22,
  },
  piano: {
    id: 'piano',
    minHz: 27.5,
    maxHz: 4200,
    minRmsDb: -52,
    clarityThreshold: 0.75,
    smoothingAlpha: 0.32,
  },
  strings: {
    id: 'strings',
    minHz: 65,
    maxHz: 3520,
    minRmsDb: -48,
    clarityThreshold: 0.78,
    smoothingAlpha: 0.20,
  },
  'voice-male': {
    id: 'voice-male',
    minHz: 75,
    maxHz: 600,
    minRmsDb: -45,
    clarityThreshold: 0.80,
    smoothingAlpha: 0.16,
  },
  'voice-female': {
    id: 'voice-female',
    minHz: 150,
    maxHz: 1200,
    minRmsDb: -45,
    clarityThreshold: 0.80,
    smoothingAlpha: 0.16,
  },
};

export interface RawPitchDetection {
  frequencyHz: number;
  clarity: number;
  rmsDb: number;
}

/**
 * Computes RMS amplitude in dBFS for a PCM buffer.
 */
export function computeRmsDb(samples: Float32Array): number {
  if (samples.length === 0) return -100;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    sumSq += s * s;
  }
  const rms = Math.sqrt(sumSq / samples.length);
  if (rms <= 1e-10) return -100;
  return 20 * Math.log10(rms);
}

/**
 * Pure TypeScript YIN fundamental frequency estimator with CMNDF + parabolic interpolation.
 * Designed for high accuracy (< 0.5 cents) and octave-error resistance across instruments & voice.
 */
export function detectPitchYin(
  samples: Float32Array,
  sampleRate: number,
  minHz: number,
  maxHz: number,
  yinThreshold = 0.15,
): RawPitchDetection {
  const rmsDb = computeRmsDb(samples);
  const n = samples.length;
  if (n < 64 || sampleRate <= 0 || rmsDb <= -95) {
    return { frequencyHz: 0, clarity: 0, rmsDb };
  }

  const halfN = Math.floor(n / 2);
  const minTau = Math.max(2, Math.floor(sampleRate / maxHz));
  const maxTau = Math.min(halfN - 1, Math.ceil(sampleRate / minHz));

  if (minTau >= maxTau) {
    return { frequencyHz: 0, clarity: 0, rmsDb };
  }

  // Step 1 & 2: Difference function d(tau) and Cumulative Mean Normalized Difference Function (CMNDF)
  const cmndf = new Float32Array(maxTau + 1);
  cmndf[0] = 1;
  let runningSum = 0;

  for (let tau = 1; tau <= maxTau; tau++) {
    let diff = 0;
    for (let i = 0; i < halfN; i++) {
      const delta = samples[i] - samples[i + tau];
      diff += delta * delta;
    }
    runningSum += diff;
    cmndf[tau] = runningSum > 0 ? (diff * tau) / runningSum : 1;
  }

  // Step 3: Absolute threshold (first local minimum below threshold prevents sub-harmonic octave errors)
  let tauEstimate = -1;
  for (let tau = minTau; tau <= maxTau; tau++) {
    if (cmndf[tau] < yinThreshold) {
      while (tau + 1 <= maxTau && cmndf[tau + 1] < cmndf[tau]) {
        tau++;
      }
      tauEstimate = tau;
      break;
    }
  }

  // Fallback to global minimum within [minTau, maxTau] so clarity is still accurately reported
  if (tauEstimate === -1) {
    let minVal = Number.POSITIVE_INFINITY;
    for (let tau = minTau; tau <= maxTau; tau++) {
      if (cmndf[tau] < minVal) {
        minVal = cmndf[tau];
        tauEstimate = tau;
      }
    }
  }

  if (tauEstimate <= 0) {
    return { frequencyHz: 0, clarity: 0, rmsDb };
  }

  // Step 4: Parabolic interpolation around tauEstimate for sub-sample precision
  let betterTau = tauEstimate;
  if (tauEstimate > 1 && tauEstimate < maxTau) {
    const s0 = cmndf[tauEstimate - 1];
    const s1 = cmndf[tauEstimate];
    const s2 = cmndf[tauEstimate + 1];
    const denom = 2 * (2 * s1 - s2 - s0);
    if (Math.abs(denom) > 1e-12) {
      const shift = (s2 - s0) / denom;
      if (Math.abs(shift) <= 1) {
        betterTau = tauEstimate + shift;
      }
    }
  }

  const frequencyHz = sampleRate / betterTau;
  const clarity = Math.max(0, Math.min(1, 1 - cmndf[tauEstimate]));

  if (frequencyHz < minHz || frequencyHz > maxHz || !Number.isFinite(frequencyHz)) {
    return { frequencyHz: 0, clarity: 0, rmsDb };
  }

  return { frequencyHz, clarity, rmsDb };
}

/**
 * Exponential pitch smoother in continuous MIDI space to steady vibrato while
 * snapping immediately on intentional note changes (> 1.2 semitones).
 */
export class PitchSmoother {
  private smoothedMidi: number | null = null;
  private invalidStreak = 0;

  reset(): void {
    this.smoothedMidi = null;
    this.invalidStreak = 0;
  }

  update(midiFloat: number, isValid: boolean, alpha: number): number {
    if (!isValid || midiFloat <= 0) {
      this.invalidStreak++;
      if (this.invalidStreak >= 3) {
        this.smoothedMidi = null;
      }
      return this.smoothedMidi ?? 0;
    }

    this.invalidStreak = 0;
    if (this.smoothedMidi === null || Math.abs(midiFloat - this.smoothedMidi) > 1.2) {
      this.smoothedMidi = midiFloat;
    } else {
      const clampedAlpha = Math.max(0.05, Math.min(1, alpha));
      this.smoothedMidi = this.smoothedMidi + clampedAlpha * (midiFloat - this.smoothedMidi);
    }

    return this.smoothedMidi;
  }
}

/**
 * Builds a complete PitchFrame from a raw pitch detection result, preset, and tuning config.
 */
export function buildPitchFrame(
  raw: RawPitchDetection,
  timestamp: number,
  presetId: InstrumentPresetId,
  tuningConfig: TuningConfig,
  smoother?: PitchSmoother,
): PitchFrame {
  const preset = INSTRUMENT_PRESETS[presetId];
  const isValid =
    raw.frequencyHz >= preset.minHz &&
    raw.frequencyHz <= preset.maxHz &&
    raw.rmsDb >= preset.minRmsDb &&
    raw.clarity >= preset.clarityThreshold;

  if (!isValid) {
    smoother?.update(0, false, preset.smoothingAlpha);
    return {
      timestamp,
      frequencyHz: raw.frequencyHz,
      midiFloat: 0,
      smoothedMidiFloat: 0,
      nearestMidi: 69,
      targetHz: tuningConfig.a4Hz,
      centsOffset: 0,
      lowerBoundCents: -50,
      upperBoundCents: 50,
      clarity: raw.clarity,
      rmsDb: raw.rmsDb,
      isValid: false,
    };
  }

  const midiFloat = frequencyHzToMidiFloat(raw.frequencyHz, tuningConfig.a4Hz);
  const smoothedMidiFloat = smoother
    ? smoother.update(midiFloat, true, preset.smoothingAlpha)
    : midiFloat;

  const smoothedHz =
    tuningConfig.a4Hz * Math.pow(2, (smoothedMidiFloat - 69) / 12);
  const nearest = findNearestNote(smoothedHz, tuningConfig);

  return {
    timestamp,
    frequencyHz: raw.frequencyHz,
    midiFloat,
    smoothedMidiFloat,
    nearestMidi: nearest.nearestMidi,
    targetHz: nearest.targetHz,
    centsOffset: nearest.centsOffset,
    lowerBoundCents: nearest.lowerBoundCents,
    upperBoundCents: nearest.upperBoundCents,
    clarity: raw.clarity,
    rmsDb: raw.rmsDb,
    isValid: true,
  };
}
