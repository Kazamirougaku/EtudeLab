import { describe, expect, it } from 'vitest';
import { TEMPERAMENT_IDS, type TuningConfig } from '../types';
import {
  calculateTransposeCents,
  findNearestNote,
  getPitchClassCentsTable,
  midiToFrequencyHz,
  resolveEffectiveTonic,
} from './index';

describe('core/tuning — 5 temperaments (7 variants), A4 anchoring & boundaries', () => {
  it('strictly anchors A4 (MIDI 69) to a4Hz across all 7 temperaments and all 12 tonics', () => {
    for (const temperament of TEMPERAMENT_IDS) {
      for (let tonic = 0; tonic < 12; tonic++) {
        for (const a4Hz of [415, 440, 442, 466]) {
          const config: TuningConfig = { temperament, a4Hz, tonicPitchClass: tonic };
          expect(midiToFrequencyHz(69, config)).toBeCloseTo(a4Hz, 9);
          expect(midiToFrequencyHz(81, config)).toBeCloseTo(a4Hz * 2, 8);
          expect(midiToFrequencyHz(57, config)).toBeCloseTo(a4Hz / 2, 8);
        }
      }
    }
  });

  it('produces exact 5-limit Just Intonation ratios for C major and D major', () => {
    // C Major: A4 = 440 -> C4 = 440 / (5/3) = 264 Hz, E4 = 264 * 5/4 = 330 Hz, G4 = 264 * 3/2 = 396 Hz
    const jiC: TuningConfig = { temperament: 'just-intonation', a4Hz: 440, tonicPitchClass: 0 };
    expect(midiToFrequencyHz(60, jiC)).toBeCloseTo(264, 6);
    expect(midiToFrequencyHz(64, jiC)).toBeCloseTo(330, 6);
    expect(midiToFrequencyHz(67, jiC)).toBeCloseTo(396, 6);
    expect(midiToFrequencyHz(72, jiC)).toBeCloseTo(528, 6);

    // D Major: A4 = 440 is pure 3/2 above D4 -> D4 = 440 / 1.5 = 293.3333 Hz, F#4 = D4 * 5/4 = 366.6667 Hz
    const jiD: TuningConfig = { temperament: 'just-intonation', a4Hz: 440, tonicPitchClass: 2 };
    expect(midiToFrequencyHz(62, jiD)).toBeCloseTo(440 / 1.5, 6);
    expect(midiToFrequencyHz(66, jiD)).toBeCloseTo((440 / 1.5) * (5 / 4), 6);
  });

  it('maps minor keys to relative major for Just Intonation', () => {
    expect(resolveEffectiveTonic(9, 'minor')).toBe(0); // A minor -> C major
    expect(resolveEffectiveTonic(2, 'minor')).toBe(5); // D minor -> F major
    expect(resolveEffectiveTonic(0, 'major')).toBe(0); // C major -> C major
  });

  it('keeps Baroque 3 temperaments and Quarter-Comma Meantone fixed to C regardless of tonicPitchClass', () => {
    const fixedIds = [
      'werckmeister-3',
      'vallotti',
      'kirnberger-3',
      'meantone-quarter',
    ] as const;

    for (const temperament of fixedIds) {
      const tableC = getPitchClassCentsTable(temperament, 0);
      const tableD = getPitchClassCentsTable(temperament, 2);
      const tableFs = getPitchClassCentsTable(temperament, 6);
      expect(tableD).toEqual(tableC);
      expect(tableFs).toEqual(tableC);

      // Strictly monotonically increasing from C (0) to B (< 1200)
      for (let i = 1; i < 12; i++) {
        expect(tableC[i]).toBeGreaterThan(tableC[i - 1]);
      }
      expect(tableC[11]).toBeLessThan(1200);
    }

    // Verify Kirnberger III & Quarter-Comma Meantone have pure 5:4 C-E major third (~386.3137c)
    const pureM3 = 1200 * Math.log2(5 / 4);
    expect(getPitchClassCentsTable('kirnberger-3')[4]).toBeCloseTo(pureM3, 5);
    expect(getPitchClassCentsTable('meantone-quarter')[4]).toBeCloseTo(pureM3, 5);
  });

  it('computes exact midpoint boundaries for 12-TET and asymmetric non-12-TET temperaments', () => {
    const tet: TuningConfig = { temperament: '12-tet', a4Hz: 440, tonicPitchClass: 0 };
    const hitA4 = findNearestNote(440, tet);
    expect(hitA4.nearestMidi).toBe(69);
    expect(hitA4.centsOffset).toBeCloseTo(0, 6);
    expect(hitA4.lowerBoundCents).toBeCloseTo(-50, 6);
    expect(hitA4.upperBoundCents).toBeCloseTo(50, 6);

    // Just Intonation C: C->C# is 16/15 (111.73c), B->C is 16/15 (111.73c), C#->D is 135/128 (92.18c)
    const jiC: TuningConfig = { temperament: 'just-intonation', a4Hz: 440, tonicPitchClass: 0 };
    const hitCSharp = findNearestNote(midiToFrequencyHz(61, jiC), jiC);
    expect(hitCSharp.nearestMidi).toBe(61);
    expect(hitCSharp.centsOffset).toBeCloseTo(0, 6);
    // Asymmetric bounds around C#: lower half of (C->C# = 111.73c), upper half of (C#->D = 92.18c)
    expect(hitCSharp.lowerBoundCents).toBeCloseTo(-111.731 / 2, 2);
    expect(hitCSharp.upperBoundCents).toBeCloseTo(92.179 / 2, 2);
    expect(Math.abs(hitCSharp.lowerBoundCents)).not.toBeCloseTo(hitCSharp.upperBoundCents, 1);
  });

  it('calculates transpose cents accurately with applyTemperament off vs on (SPEC §5A & §5C)', () => {
    const jiC: TuningConfig = { temperament: 'just-intonation', a4Hz: 440, tonicPitchClass: 0 };
    // Off (default): standard 12-TET 100c per semitone
    expect(calculateTransposeCents(4, 10, jiC, false)).toBe(410);
    // On: pure major third (386.3137c) + 10c
    expect(calculateTransposeCents(4, 10, jiC, true)).toBeCloseTo(
      1200 * Math.log2(5 / 4) + 10,
      5,
    );

    // Baroque fixed-C: Werckmeister III with tonic=D still computes C -> C + 4 (C -> E = 390.225c)
    const werckD: TuningConfig = { temperament: 'werckmeister-3', a4Hz: 440, tonicPitchClass: 2 };
    const werckC: TuningConfig = { temperament: 'werckmeister-3', a4Hz: 440, tonicPitchClass: 0 };
    expect(calculateTransposeCents(4, 0, werckD, true)).toBeCloseTo(
      calculateTransposeCents(4, 0, werckC, true),
      6,
    );
    expect(calculateTransposeCents(4, 0, werckD, true)).toBeCloseTo(390.225, 2);
  });

  it('verifies Pythagorean pure 3:2 fifths, Vallotti 1/6-comma fifths & Meantone wolf fifth', () => {
    const pureFifth = 1200 * Math.log2(3 / 2);
    const pythG: TuningConfig = { temperament: 'pythagorean', a4Hz: 440, tonicPitchClass: 7 };
    // G4 (67) -> D5 (74) must be exact 3:2 pure fifth
    const ratioGD = midiToFrequencyHz(74, pythG) / midiToFrequencyHz(67, pythG);
    expect(ratioGD).toBeCloseTo(1.5, 6);

    // Vallotti: C-G narrowed by 1/6 Pythagorean comma (~698.045c), B-F# pure 3:2 (~701.955c)
    const vallotti = getPitchClassCentsTable('vallotti');
    const pc = 1200 * Math.log2(531441 / 524288);
    expect(vallotti[7] - vallotti[0]).toBeCloseTo(pureFifth - pc / 6, 4);
    expect(vallotti[6] + 1200 - vallotti[11]).toBeCloseTo(pureFifth, 4);

    // Quarter-Comma Meantone wolf fifth: G# -> Eb (~737.638c)
    const meantone = getPitchClassCentsTable('meantone-quarter');
    const wolfFifth = meantone[3] + 1200 - meantone[8];
    expect(wolfFifth).toBeCloseTo(737.638, 2);
  });
});
