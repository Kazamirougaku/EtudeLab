import { describe, expect, it } from 'vitest';
import {
  buildChromaticPadItems,
  calculateInstrumentTranspose,
  midiToJianpu,
  midiToLetterName,
} from './index';

describe('core/notation — Jianpu conversion, letter formatting & instrument transpose', () => {
  it('converts MIDI notes to Jianpu in 1=C with octaveShift=0 (SPEC examples)', () => {
    const opts = { jianpuKey: 0, octaveShift: 0 as const, accidentalPref: 'sharp' as const };
    // C4 (60) -> 1 (0), A4 (69) -> 6 (0), C5 (72) -> 1 (+1), G3 (55) -> 5 (-1)
    expect(midiToJianpu(60, opts)).toEqual({ degree: 1, accidental: '', octaveOffset: 0 });
    expect(midiToJianpu(69, opts)).toEqual({ degree: 6, accidental: '', octaveOffset: 0 });
    expect(midiToJianpu(72, opts)).toEqual({ degree: 1, accidental: '', octaveOffset: 1 });
    expect(midiToJianpu(55, opts)).toEqual({ degree: 5, accidental: '', octaveOffset: -1 });
  });

  it('converts MIDI notes to Jianpu in 1=D with octaveShift=0 (SPEC examples)', () => {
    const opts = { jianpuKey: 2, octaveShift: 0 as const, accidentalPref: 'sharp' as const };
    // D4 (62) -> 1 (0), A4 (69) -> 5 (0), D5 (74) -> 1 (+1)
    expect(midiToJianpu(62, opts)).toEqual({ degree: 1, accidental: '', octaveOffset: 0 });
    expect(midiToJianpu(69, opts)).toEqual({ degree: 5, accidental: '', octaveOffset: 0 });
    expect(midiToJianpu(74, opts)).toEqual({ degree: 1, accidental: '', octaveOffset: 1 });
  });

  it('respects octaveShift (-1 / 0 / +1) and sharp/flat accidental preference', () => {
    // 1=B (11): octaveShift 0 -> B4 (71) is middle 1; octaveShift -1 -> B3 (59) is middle 1
    expect(
      midiToJianpu(71, { jianpuKey: 11, octaveShift: 0, accidentalPref: 'sharp' }),
    ).toEqual({ degree: 1, accidental: '', octaveOffset: 0 });
    expect(
      midiToJianpu(59, { jianpuKey: 11, octaveShift: -1, accidentalPref: 'sharp' }),
    ).toEqual({ degree: 1, accidental: '', octaveOffset: 0 });

    // C#4 (61) in 1=C: #1 vs b2
    expect(
      midiToJianpu(61, { jianpuKey: 0, octaveShift: 0, accidentalPref: 'sharp' }),
    ).toEqual({ degree: 1, accidental: '#', octaveOffset: 0 });
    expect(
      midiToJianpu(61, { jianpuKey: 0, octaveShift: 0, accidentalPref: 'flat' }),
    ).toEqual({ degree: 2, accidental: 'b', octaveOffset: 0 });
  });

  it('formats letter note names respecting sharp/flat preference', () => {
    expect(midiToLetterName(69, 'sharp')).toBe('A4');
    expect(midiToLetterName(61, 'sharp')).toBe('C#4');
    expect(midiToLetterName(61, 'flat')).toBe('Db4');
    expect(midiToLetterName(70, 'flat')).toBe('Bb4');
  });

  it('calculates shortest semitone transpose [-6, +6] and safe ±12 octave flip (SPEC Scenario A)', () => {
    // Score 1=D (2), Instrument C (0) -> -2, alternate +10
    expect(calculateInstrumentTranspose(2, 0)).toEqual({ semitones: -2, alternateSemitones: 10 });
    // Score 1=B (11), Instrument C (0) -> +1, alternate -11
    expect(calculateInstrumentTranspose(11, 0)).toEqual({ semitones: 1, alternateSemitones: -11 });
    // Score 1=F# (6), Instrument C (0) -> -6, alternate +6
    expect(calculateInstrumentTranspose(6, 0)).toEqual({ semitones: -6, alternateSemitones: 6 });
    // Same key -> 0
    expect(calculateInstrumentTranspose(5, 5)).toEqual({ semitones: 0, alternateSemitones: 0 });

    // Exhaustive check: every pair stays strictly within [-6, +6] and alternate within [-12, +12]
    for (let s = 0; s < 12; s++) {
      for (let i = 0; i < 12; i++) {
        const res = calculateInstrumentTranspose(s, i);
        expect(res.semitones).toBeGreaterThanOrEqual(-6);
        expect(res.semitones).toBeLessThanOrEqual(6);
        expect(res.alternateSemitones).toBeGreaterThanOrEqual(-12);
        expect(res.alternateSemitones).toBeLessThanOrEqual(12);
        expect(((s + res.semitones) % 12 + 12) % 12).toBe(i);
        expect(((s + res.alternateSemitones) % 12 + 12) % 12).toBe(i);
      }
    }
  });

  it('builds a full 12-semitone chromatic drone pad in both letter and Jianpu ordering', () => {
    const pad = buildChromaticPadItems(
      4,
      { jianpuKey: 2, octaveShift: 0, accidentalPref: 'sharp' },
      true,
    );
    expect(pad).toHaveLength(12);
    expect(pad[0].letterName).toBe('D4');
    expect(pad[0].jianpu).toEqual({ degree: 1, accidental: '', octaveOffset: 0 });
    expect(pad.filter((p) => p.isDiatonic)).toHaveLength(7);
    expect(pad.filter((p) => !p.isDiatonic)).toHaveLength(5);
  });

  it('handles multi-octave ±2 and ±3 offsets across all 12 keys', () => {
    const opts = { jianpuKey: 0, octaveShift: 0 as const, accidentalPref: 'flat' as const };
    // C2 (36) -> 1 (-2), C7 (96) -> 1 (+3), Eb6 (87) -> b3 (+2)
    expect(midiToJianpu(36, opts)).toEqual({ degree: 1, accidental: '', octaveOffset: -2 });
    expect(midiToJianpu(96, opts)).toEqual({ degree: 1, accidental: '', octaveOffset: 3 });
    expect(midiToJianpu(87, opts)).toEqual({ degree: 3, accidental: 'b', octaveOffset: 2 });

    // Every tonic key's middle-1 MIDI maps to degree 1 with octaveOffset 0
    for (let key = 0; key < 12; key++) {
      for (const shift of [-1, 0, 1] as const) {
        const middleDo = 60 + key + shift * 12;
        expect(midiToJianpu(middleDo, { jianpuKey: key, octaveShift: shift, accidentalPref: 'sharp' })).toEqual({
          degree: 1,
          accidental: '',
          octaveOffset: 0,
        });
      }
    }
  });
});
