import { describe, expect, it } from 'vitest';
import {
  METRONOME_BPM_MAX,
  METRONOME_BPM_MIN,
  appendTemplateBlock,
  clampBpm,
  computeMeasureBpm,
  computeTapTempoBpm,
  createDefaultMeasureBlocks,
  cycleSubdivisionTimbre,
  deserializeRhythmPattern,
  expandMeasureEvents,
  getUsedBeats,
  insertTemplateBlockAt,
  removeRhythmBlock,
  serializeRhythmPattern,
  toggleSubdivisionAccent,
  toggleSubdivisionRest,
} from './index';

describe('core/rhythm — blocks, measure capacity, 2-beat tuplets, ramp & serialization', () => {
  it('enforces BPM range [20, 400]', () => {
    expect(clampBpm(10)).toBe(METRONOME_BPM_MIN);
    expect(clampBpm(500)).toBe(METRONOME_BPM_MAX);
    expect(clampBpm(400)).toBe(400);
    expect(clampBpm(128.4)).toBe(128);
  });

  it('enforces measure capacity and supports 2-beat triplets & insertion', () => {
    let blocks = appendTemplateBlock([], 'twoBeatTriplet', 4);
    expect(getUsedBeats(blocks)).toBe(2);

    // Insert 1-beat 16th block at front -> total 3 beats
    blocks = insertTemplateBlockAt(blocks, 0, 'sixteenth4', 4);
    expect(getUsedBeats(blocks)).toBe(3);
    expect(blocks[0].templateId).toBe('sixteenth4');
    expect(blocks[1].templateId).toBe('twoBeatTriplet');

    // Trying to add another 2-beat block (3 + 2 > 4) is blocked
    const rejected = appendTemplateBlock(blocks, 'twoBeatTriplet', 4);
    expect(rejected).toHaveLength(2);
    expect(getUsedBeats(rejected)).toBe(3);

    // Expanding a 3-beat measure inside 4/4 auto-pads remaining 1 beat with rest
    const events = expandMeasureEvents(blocks, 4);
    expect(events[events.length - 1].timbre).toBe('rest');
    expect(events[events.length - 1].beatOffset).toBeCloseTo(3, 5);
    expect(events[events.length - 1].durationBeats).toBeCloseTo(1, 5);

    // Verify 2-beat triplet spacing: offsets 1.0, 1.6667, 2.3333
    const tripletEvents = events.filter((e) => e.blockId === blocks[1].id);
    expect(tripletEvents).toHaveLength(3);
    expect(tripletEvents[0].beatOffset).toBeCloseTo(1, 5);
    expect(tripletEvents[1].beatOffset).toBeCloseTo(1 + 2 / 3, 5);
    expect(tripletEvents[2].beatOffset).toBeCloseTo(1 + 4 / 3, 5);
  });

  it('supports cycling 5 drum timbres, accent toggle, rest toggle & block deletion', () => {
    let blocks = createDefaultMeasureBlocks({ numerator: 2, denominator: 4 });
    const id0 = blocks[0].id;
    expect(blocks[0].subdivisions[0]).toBe('kick');
    expect(blocks[0].accents[0]).toBe(true);

    blocks = cycleSubdivisionTimbre(blocks, id0, 0);
    expect(blocks[0].subdivisions[0]).toBe('snare');

    blocks = toggleSubdivisionAccent(blocks, id0, 0);
    expect(blocks[0].accents[0]).toBe(false);

    blocks = toggleSubdivisionRest(blocks, id0, 0);
    expect(blocks[0].subdivisions[0]).toBe('rest');

    blocks = removeRhythmBlock(blocks, id0);
    expect(blocks).toHaveLength(1);
  });

  it('computes Tempo Ramp BPM up and down cleanly up to 400 BPM', () => {
    const upRamp = {
      enabled: true,
      startBpm: 100,
      targetBpm: 130,
      stepBpm: 10,
      everyNMeasures: 2,
    };
    expect(computeMeasureBpm(0, 100, upRamp)).toBe(100);
    expect(computeMeasureBpm(1, 100, upRamp)).toBe(100);
    expect(computeMeasureBpm(2, 100, upRamp)).toBe(110);
    expect(computeMeasureBpm(4, 100, upRamp)).toBe(120);
    expect(computeMeasureBpm(6, 100, upRamp)).toBe(130);
    expect(computeMeasureBpm(20, 100, upRamp)).toBe(130);

    const downRamp = {
      enabled: true,
      startBpm: 380,
      targetBpm: 340,
      stepBpm: 15,
      everyNMeasures: 1,
    };
    expect(computeMeasureBpm(0, 380, downRamp)).toBe(380);
    expect(computeMeasureBpm(1, 380, downRamp)).toBe(365);
    expect(computeMeasureBpm(2, 380, downRamp)).toBe(350);
    expect(computeMeasureBpm(3, 380, downRamp)).toBe(340);
  });

  it('calculates Tap Tempo BPM accurately', () => {
    // 500ms interval -> 120 BPM
    expect(computeTapTempoBpm([1000, 1500, 2000, 2500])).toBe(120);
    // 250ms interval -> 240 BPM
    expect(computeTapTempoBpm([0, 250, 500])).toBe(240);
    expect(computeTapTempoBpm([1000])).toBeNull();
  });

  it('round-trips compact text pattern serialization and JSON import', () => {
    let blocks = appendTemplateBlock([], 'twoBeatTriplet', 4);
    blocks = appendTemplateBlock(blocks, 'dottedEighth', 4);
    const code = serializeRhythmPattern({
      timeSignature: { numerator: 4, denominator: 4 },
      bpm: 136,
      blocks,
    });
    expect(code.startsWith('MPW1|4/4|136|')).toBe(true);

    const parsed = deserializeRhythmPattern(code);
    expect(parsed).not.toBeNull();
    expect(parsed?.bpm).toBe(136);
    expect(parsed?.timeSignature).toEqual({ numerator: 4, denominator: 4 });
    expect(parsed?.blocks).toHaveLength(2);
    expect(parsed?.blocks[0].beatsDuration).toBe(2);
    expect(parsed?.blocks[0].subdivisions).toEqual(['kick', 'snare', 'tom']);
    expect(parsed?.blocks[1].subdivisions).toEqual(['snare', 'rest', 'rest', 'hihat']);
  });

  it('supports odd meters (7/8), 2-beat quintuplets, JSON import & invalid code rejection', () => {
    let blocks = appendTemplateBlock([], 'twoBeatQuintuplet', 7);
    blocks = appendTemplateBlock(blocks, 'quarter1', 7);
    const events = expandMeasureEvents(blocks, 7);

    // 2-beat quintuplet offsets: 0, 0.4, 0.8, 1.2, 1.6
    const quintEvents = events.filter((e) => e.blockId === blocks[0].id);
    expect(quintEvents).toHaveLength(5);
    expect(quintEvents[1].beatOffset).toBeCloseTo(0.4, 5);
    expect(quintEvents[4].beatOffset).toBeCloseTo(1.6, 5);

    // Remaining 4 beats (7 - 3) auto-padded with rests
    const padEvents = events.filter((e) => e.blockId === '__pad__');
    expect(padEvents).toHaveLength(4);

    // JSON import & invalid format rejection
    const jsonStr = JSON.stringify({
      timeSignature: { numerator: 5, denominator: 4 },
      bpm: 150,
      blocks,
    });
    const parsedJson = deserializeRhythmPattern(jsonStr);
    expect(parsedJson?.timeSignature).toEqual({ numerator: 5, denominator: 4 });
    expect(parsedJson?.bpm).toBe(150);
    expect(deserializeRhythmPattern('INVALID_CODE')).toBeNull();
  });
});
