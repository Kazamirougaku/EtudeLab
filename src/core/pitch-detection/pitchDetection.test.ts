import { describe, expect, it } from 'vitest';
import type { TuningConfig } from '../types';
import {
  PitchSmoother,
  buildPitchFrame,
  computeRmsDb,
  detectPitchYin,
} from './index';

function generateTone(
  freqHz: number,
  sampleRate: number,
  length: number,
  harmonics: readonly number[] = [1],
  amplitude = 0.5,
): Float32Array {
  const buf = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    let val = 0;
    for (let h = 0; h < harmonics.length; h++) {
      val += harmonics[h] * Math.sin((2 * Math.PI * freqHz * (h + 1) * i) / sampleRate);
    }
    buf[i] = val * amplitude;
  }
  return buf;
}

describe('core/pitch-detection — YIN estimator, vibrato smoother & PitchFrame builder', () => {
  const sr = 48000;
  const tet440: TuningConfig = { temperament: '12-tet', a4Hz: 440, tonicPitchClass: 0 };

  it('accurately detects pure sine A4 (440Hz) and flute-like harmonic D5 (587.33Hz)', () => {
    const a4Buf = generateTone(440, sr, 2048);
    const a4Raw = detectPitchYin(a4Buf, sr, 55, 4200);
    expect(a4Raw.frequencyHz).toBeCloseTo(440, 1);
    expect(a4Raw.clarity).toBeGreaterThan(0.95);
    expect(a4Raw.rmsDb).toBeGreaterThan(-20);

    const frame = buildPitchFrame(a4Raw, 1000, 'chromatic', tet440);
    expect(frame.isValid).toBe(true);
    expect(frame.nearestMidi).toBe(69);
    expect(Math.abs(frame.centsOffset)).toBeLessThan(1);

    // Flute harmonic waveform (fundamental + 2nd + 3rd harmonics)
    const d5Freq = 587.3295;
    const fluteBuf = generateTone(d5Freq, sr, 2048, [1.0, 0.35, 0.14], 0.4);
    const fluteRaw = detectPitchYin(fluteBuf, sr, 240, 2650);
    expect(fluteRaw.frequencyHz).toBeCloseTo(d5Freq, 0);
    expect(fluteRaw.clarity).toBeGreaterThan(0.9);
  });

  it('rejects silence and low-amplitude signals as invalid', () => {
    const silence = new Float32Array(2048);
    expect(computeRmsDb(silence)).toBe(-100);
    const raw = detectPitchYin(silence, sr, 55, 4200);
    const frame = buildPitchFrame(raw, 1000, 'chromatic', tet440);
    expect(frame.isValid).toBe(false);
  });

  it('smooths small vibrato while snapping immediately on large pitch jumps', () => {
    const smoother = new PitchSmoother();
    // Simulate A4 with ±0.2 semitone vibrato
    const s1 = smoother.update(69.0, true, 0.25);
    const s2 = smoother.update(69.2, true, 0.25);
    expect(s1).toBeCloseTo(69.0, 5);
    expect(s2).toBeCloseTo(69.05, 5); // smoothed, not jumping all the way to 69.2

    // Intentional jump to C5 (72.0): snaps immediately (> 1.2 semitone threshold)
    const s3 = smoother.update(72.0, true, 0.25);
    expect(s3).toBeCloseTo(72.0, 5);

    // Resets cleanly after 3 consecutive invalid frames
    smoother.update(0, false, 0.25);
    smoother.update(0, false, 0.25);
    smoother.update(0, false, 0.25);
    expect(smoother.update(64.5, true, 0.25)).toBeCloseTo(64.5, 5);
  });

  it('rejects broadband noise and evaluates non-12-TET Just Intonation bounds accurately', () => {
    // Deterministic pseudo-random noise
    const noise = new Float32Array(2048);
    let seed = 12345;
    for (let i = 0; i < noise.length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      noise[i] = ((seed / 0xffffffff) * 2 - 1) * 0.4;
    }
    const rawNoise = detectPitchYin(noise, sr, 55, 4200);
    const noiseFrame = buildPitchFrame(rawNoise, 1000, 'chromatic', tet440);
    expect(noiseFrame.isValid).toBe(false);

    // Pure Just Intonation C4 = 264 Hz (when A4 = 440 Hz)
    const jiC: TuningConfig = { temperament: 'just-intonation', a4Hz: 440, tonicPitchClass: 0 };
    const c4JiBuf = generateTone(264, sr, 2048, [1, 0.4, 0.2], 0.45);
    const rawC4 = detectPitchYin(c4JiBuf, sr, 150, 1200);
    const frameC4 = buildPitchFrame(rawC4, 1000, 'voice-female', jiC);
    expect(frameC4.isValid).toBe(true);
    expect(frameC4.nearestMidi).toBe(60);
    expect(Math.abs(frameC4.centsOffset)).toBeLessThan(1.5);
    expect(frameC4.targetHz).toBeCloseTo(264, 2);
  });
});
