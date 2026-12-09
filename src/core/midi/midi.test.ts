import { describe, expect, it } from 'vitest';
import type { MidiTrackInfo, NoteEvent, TuningConfig } from '../types';
import {
  createDemoModulationSequence,
  detectMelodyTrackIndex,
  estimateKeyFromNotes,
  getActiveKeyMarker,
  resolveMidiNoteTuning,
  scanKeyMarkers,
} from './index';

function makeScaleNotes(
  rootMidi: number,
  intervals: readonly number[],
  measureStart: number,
): NoteEvent[] {
  const notes: NoteEvent[] = [];
  let beat = measureStart * 4;
  // Repeat scale / triad emphasis over 4 measures
  for (let rep = 0; rep < 2; rep++) {
    for (const semi of intervals) {
      notes.push({
        midi: rootMidi + semi,
        startSec: beat * 0.5,
        durationSec: 0.45,
        velocity: 0.8,
        measureIndex: Math.floor(beat / 4),
      });
      beat += 1;
    }
  }
  return notes;
}

describe('core/midi — Krumhansl-Schmuckler key scanner, melody detection & dynamic JI', () => {
  it('identifies C Major and A Minor melodies accurately', () => {
    const cMajNotes = makeScaleNotes(60, [0, 4, 7, 12, 11, 9, 7, 0], 0);
    const cEst = estimateKeyFromNotes(cMajNotes);
    expect(cEst.tonicPitchClass).toBe(0);
    expect(cEst.mode).toBe('major');

    const aMinNotes = makeScaleNotes(57, [0, 3, 7, 12, 10, 8, 7, 0], 0);
    const aEst = estimateKeyFromNotes(aMinNotes);
    expect(aEst.tonicPitchClass).toBe(9);
    expect(aEst.mode).toBe('minor');
  });

  it('detects modulation in the built-in C Major -> D Major demo sequence', () => {
    const demo = createDemoModulationSequence();
    expect(demo.keyMarkers.length).toBeGreaterThanOrEqual(2);
    expect(demo.keyMarkers[0].measureIndex).toBe(0);
    expect(demo.keyMarkers[0].tonicPitchClass).toBe(0); // C
    expect(demo.keyMarkers[0].mode).toBe('major');

    const modulation = demo.keyMarkers[demo.keyMarkers.length - 1];
    expect(modulation.measureIndex).toBe(4);
    expect(modulation.tonicPitchClass).toBe(2); // D
    expect(modulation.mode).toBe('major');
  });

  it('auto-selects melody track over percussion and chordal bass tracks', () => {
    const tracks: MidiTrackInfo[] = [
      { index: 0, name: 'Drums', instrumentName: 'drums', channel: 9, isPercussion: true, noteCount: 40 },
      { index: 1, name: 'Piano Chords', instrumentName: 'piano', channel: 0, isPercussion: false, noteCount: 30 },
      { index: 2, name: 'Flute Melody', instrumentName: 'flute', channel: 1, isPercussion: false, noteCount: 24 },
    ];

    // Track 1 has simultaneous low chords; Track 2 has monophonic upper-register melody
    const chordNotes: NoteEvent[] = Array.from({ length: 30 }, (_, i) => ({
      midi: 48 + (i % 3) * 4,
      startSec: Math.floor(i / 3) * 0.5,
      durationSec: 0.4,
      velocity: 0.7,
      measureIndex: Math.floor(i / 12),
    }));
    const melodyNotes: NoteEvent[] = Array.from({ length: 24 }, (_, i) => ({
      midi: 72 + (i % 7),
      startSec: i * 0.5,
      durationSec: 0.45,
      velocity: 0.85,
      measureIndex: Math.floor(i / 4),
    }));

    expect(detectMelodyTrackIndex(tracks, [[], chordNotes, melodyNotes])).toBe(2);
  });

  it('shifts keyMarkers on transpose and resolves minor keys to Relative Major for Dynamic JI', () => {
    const markers = scanKeyMarkers(makeScaleNotes(57, [0, 3, 7, 12, 10, 8, 7, 0], 0));
    expect(markers[0].tonicPitchClass).toBe(9); // A minor
    expect(markers[0].mode).toBe('minor');

    // Transpose +2 semitones -> B minor (11); Relative Major of B minor is D Major (2)
    const shifted = getActiveKeyMarker(markers, 0, 2);
    expect(shifted.tonicPitchClass).toBe(11);

    const baseTuning: TuningConfig = { temperament: '12-tet', a4Hz: 442, tonicPitchClass: 0 };
    const resolved = resolveMidiNoteTuning(0, baseTuning, true, markers, 2);
    expect(resolved.temperament).toBe('just-intonation');
    expect(resolved.a4Hz).toBe(442);
    expect(resolved.tonicPitchClass).toBe(2); // D Major (Relative Major of B minor)
  });

  it('handles empty note arrays and static temperament mode cleanly', () => {
    const emptyMarkers = scanKeyMarkers([]);
    expect(emptyMarkers).toHaveLength(1);
    expect(emptyMarkers[0].tonicPitchClass).toBe(0);

    const staticTuning: TuningConfig = {
      temperament: 'werckmeister-3',
      a4Hz: 415,
      tonicPitchClass: 2,
    };
    const resolved = resolveMidiNoteTuning(0, staticTuning, false, emptyMarkers, 3);
    expect(resolved).toEqual(staticTuning);
  });
});
