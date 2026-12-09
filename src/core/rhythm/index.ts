import type { DrumTimbre, RhythmBlock } from '../types';

export const METRONOME_BPM_MIN = 20;
export const METRONOME_BPM_MAX = 400;
export const METRONOME_BPM_DEFAULT = 120;

export interface TimeSignature {
  readonly numerator: number;
  readonly denominator: 4 | 8;
}

export const PRESET_TIME_SIGNATURES: readonly TimeSignature[] = [
  { numerator: 2, denominator: 4 },
  { numerator: 3, denominator: 4 },
  { numerator: 4, denominator: 4 },
  { numerator: 5, denominator: 4 },
  { numerator: 6, denominator: 8 },
  { numerator: 7, denominator: 8 },
  { numerator: 9, denominator: 8 },
  { numerator: 12, denominator: 8 },
] as const;

export const PLAYABLE_DRUM_TIMBRES: readonly Exclude<DrumTimbre, 'rest'>[] = [
  'kick',
  'snare',
  'hihat',
  'tom',
  'rimshot',
] as const;

export interface RhythmTemplateDef {
  readonly templateId: string;
  readonly labelKey: string;
  readonly beatsDuration: number;
  readonly subdivisions: readonly DrumTimbre[];
  readonly defaultAccents: readonly boolean[];
}

export const RHYTHM_TEMPLATES: readonly RhythmTemplateDef[] = [
  {
    templateId: 'quarter1',
    labelKey: 'rhythm.template.quarter1',
    beatsDuration: 1,
    subdivisions: ['rimshot'],
    defaultAccents: [false],
  },
  {
    templateId: 'eighth2',
    labelKey: 'rhythm.template.eighth2',
    beatsDuration: 1,
    subdivisions: ['hihat', 'hihat'],
    defaultAccents: [true, false],
  },
  {
    templateId: 'triplet3',
    labelKey: 'rhythm.template.triplet3',
    beatsDuration: 1,
    subdivisions: ['hihat', 'hihat', 'hihat'],
    defaultAccents: [true, false, false],
  },
  {
    templateId: 'sixteenth4',
    labelKey: 'rhythm.template.sixteenth4',
    beatsDuration: 1,
    subdivisions: ['hihat', 'hihat', 'hihat', 'hihat'],
    defaultAccents: [true, false, false, false],
  },
  {
    templateId: 'dottedEighth',
    labelKey: 'rhythm.template.dottedEighth',
    beatsDuration: 1,
    subdivisions: ['snare', 'rest', 'rest', 'hihat'],
    defaultAccents: [true, false, false, false],
  },
  {
    templateId: 'syncopated',
    labelKey: 'rhythm.template.syncopated',
    beatsDuration: 1,
    subdivisions: ['rest', 'hihat'],
    defaultAccents: [false, true],
  },
  {
    templateId: 'twoBeatTriplet',
    labelKey: 'rhythm.template.twoBeatTriplet',
    beatsDuration: 2,
    subdivisions: ['kick', 'snare', 'tom'],
    defaultAccents: [true, false, false],
  },
  {
    templateId: 'twoBeatQuintuplet',
    labelKey: 'rhythm.template.twoBeatQuintuplet',
    beatsDuration: 2,
    subdivisions: ['kick', 'hihat', 'snare', 'hihat', 'tom'],
    defaultAccents: [true, false, false, false, false],
  },
  {
    templateId: 'rest1',
    labelKey: 'rhythm.template.rest1',
    beatsDuration: 1,
    subdivisions: ['rest'],
    defaultAccents: [false],
  },
] as const;

export interface ExpandedBeatEvent {
  readonly blockId: string;
  readonly subIndex: number;
  /** Offset from start of measure in beat units [0, measureBeats). */
  readonly beatOffset: number;
  readonly durationBeats: number;
  readonly timbre: DrumTimbre;
  readonly accent: boolean;
}

export interface TempoRampConfig {
  enabled: boolean;
  startBpm: number;
  targetBpm: number;
  stepBpm: number; // positive step size
  everyNMeasures: number; // >= 1
}

let blockCounter = 0;

export function createBlockId(): string {
  blockCounter += 1;
  return `blk-${Date.now().toString(36)}-${blockCounter}`;
}

export function clampBpm(bpm: number): number {
  if (!Number.isFinite(bpm)) return METRONOME_BPM_DEFAULT;
  return Math.max(METRONOME_BPM_MIN, Math.min(METRONOME_BPM_MAX, Math.round(bpm)));
}

export function getMeasureTotalBeats(timeSig: TimeSignature): number {
  return Math.max(1, Math.trunc(timeSig.numerator));
}

export function getUsedBeats(blocks: readonly RhythmBlock[]): number {
  const sum = blocks.reduce((acc, b) => acc + b.beatsDuration, 0);
  return Math.round(sum * 10000) / 10000;
}

export function canAddBlock(
  blocks: readonly RhythmBlock[],
  blockBeats: number,
  measureBeats: number,
): boolean {
  return getUsedBeats(blocks) + blockBeats <= measureBeats + 1e-6;
}

export function instantiateTemplate(
  templateId: string,
  accentFirst = false,
): RhythmBlock | null {
  const def = RHYTHM_TEMPLATES.find((t) => t.templateId === templateId);
  if (!def) return null;
  const accents = [...def.defaultAccents];
  if (accentFirst && def.subdivisions[0] !== 'rest') {
    accents[0] = true;
  }
  return {
    id: createBlockId(),
    templateId: def.templateId,
    labelKey: def.labelKey,
    beatsDuration: def.beatsDuration,
    subdivisions: [...def.subdivisions],
    accents,
  };
}

/**
 * Generates a practical default measure matching the chosen time signature
 * (e.g. 4/4 -> [Kick!, Rimshot, Rimshot, Rimshot]).
 */
export function createDefaultMeasureBlocks(timeSig: TimeSignature): RhythmBlock[] {
  const total = getMeasureTotalBeats(timeSig);
  return Array.from({ length: total }, (_, i) => ({
    id: createBlockId(),
    templateId: 'quarter1',
    labelKey: 'rhythm.template.quarter1',
    beatsDuration: 1,
    subdivisions: [i === 0 ? 'kick' : 'rimshot'],
    accents: [i === 0],
  }));
}

export function appendTemplateBlock(
  blocks: readonly RhythmBlock[],
  templateId: string,
  measureBeats: number,
): RhythmBlock[] {
  const def = RHYTHM_TEMPLATES.find((t) => t.templateId === templateId);
  if (!def || !canAddBlock(blocks, def.beatsDuration, measureBeats)) {
    return [...blocks];
  }
  const block = instantiateTemplate(templateId, blocks.length === 0);
  return block ? [...blocks, block] : [...blocks];
}

export function insertTemplateBlockAt(
  blocks: readonly RhythmBlock[],
  index: number,
  templateId: string,
  measureBeats: number,
): RhythmBlock[] {
  const def = RHYTHM_TEMPLATES.find((t) => t.templateId === templateId);
  if (!def || !canAddBlock(blocks, def.beatsDuration, measureBeats)) {
    return [...blocks];
  }
  const clampedIdx = Math.max(0, Math.min(blocks.length, index));
  const block = instantiateTemplate(templateId, clampedIdx === 0 && blocks.length === 0);
  if (!block) return [...blocks];
  const next = [...blocks];
  next.splice(clampedIdx, 0, block);
  return next;
}

export function trimBlocksToMeasureBeats(
  blocks: readonly RhythmBlock[],
  measureBeats: number,
): RhythmBlock[] {
  const result: RhythmBlock[] = [];
  let acc = 0;
  for (const b of blocks) {
    if (acc + b.beatsDuration <= measureBeats + 1e-6) {
      result.push(b);
      acc += b.beatsDuration;
    }
  }
  return result;
}

export function cycleSubdivisionTimbre(
  blocks: readonly RhythmBlock[],
  blockId: string,
  subIndex: number,
): RhythmBlock[] {
  return blocks.map((b) => {
    if (b.id !== blockId || subIndex < 0 || subIndex >= b.subdivisions.length) return b;
    const current = b.subdivisions[subIndex];
    let nextTimbre: DrumTimbre;
    if (current === 'rest') {
      nextTimbre = 'rimshot';
    } else {
      const idx = PLAYABLE_DRUM_TIMBRES.indexOf(current);
      nextTimbre = PLAYABLE_DRUM_TIMBRES[(idx + 1) % PLAYABLE_DRUM_TIMBRES.length];
    }
    const nextSubs = [...b.subdivisions];
    nextSubs[subIndex] = nextTimbre;
    return { ...b, subdivisions: nextSubs };
  });
}

export function toggleSubdivisionAccent(
  blocks: readonly RhythmBlock[],
  blockId: string,
  subIndex: number,
): RhythmBlock[] {
  return blocks.map((b) => {
    if (b.id !== blockId || subIndex < 0 || subIndex >= b.accents.length) return b;
    if (b.subdivisions[subIndex] === 'rest') return b;
    const nextAccents = [...b.accents];
    nextAccents[subIndex] = !nextAccents[subIndex];
    return { ...b, accents: nextAccents };
  });
}

export function toggleSubdivisionRest(
  blocks: readonly RhythmBlock[],
  blockId: string,
  subIndex: number,
): RhythmBlock[] {
  return blocks.map((b) => {
    if (b.id !== blockId || subIndex < 0 || subIndex >= b.subdivisions.length) return b;
    const nextSubs = [...b.subdivisions];
    const nextAccents = [...b.accents];
    if (nextSubs[subIndex] === 'rest') {
      nextSubs[subIndex] = 'rimshot';
    } else {
      nextSubs[subIndex] = 'rest';
      nextAccents[subIndex] = false;
    }
    return { ...b, subdivisions: nextSubs, accents: nextAccents };
  });
}

export function removeRhythmBlock(
  blocks: readonly RhythmBlock[],
  blockId: string,
): RhythmBlock[] {
  return blocks.filter((b) => b.id !== blockId);
}

/**
 * Expands rhythm blocks into exact fractional beat events over [0, measureBeats).
 * Any unfilled trailing beats up to measureBeats are automatically padded with rest events (SPEC §5F).
 */
export function expandMeasureEvents(
  blocks: readonly RhythmBlock[],
  measureBeats: number,
): ExpandedBeatEvent[] {
  const events: ExpandedBeatEvent[] = [];
  let cursor = 0;

  for (const block of blocks) {
    const count = Math.max(1, block.subdivisions.length);
    const stepDur = block.beatsDuration / count;

    for (let i = 0; i < count; i++) {
      const offset = cursor + i * stepDur;
      if (offset >= measureBeats - 1e-6) break;
      events.push({
        blockId: block.id,
        subIndex: i,
        beatOffset: offset,
        durationBeats: Math.min(stepDur, measureBeats - offset),
        timbre: block.subdivisions[i],
        accent: Boolean(block.accents[i]),
      });
    }

    cursor += block.beatsDuration;
    if (cursor >= measureBeats - 1e-6) break;
  }

  // Auto-pad unfilled remainder with silent rests so loop period always equals exact measureBeats
  while (cursor < measureBeats - 1e-6) {
    const padDur = Math.min(1, measureBeats - cursor);
    events.push({
      blockId: '__pad__',
      subIndex: 0,
      beatOffset: cursor,
      durationBeats: padDur,
      timbre: 'rest',
      accent: false,
    });
    cursor += padDur;
  }

  return events;
}

/**
 * Computes the active BPM for a 0-indexed measure under Tempo Ramp (SPEC §5F).
 */
export function computeMeasureBpm(
  measureIndex: number,
  baseBpm: number,
  ramp: TempoRampConfig,
): number {
  if (!ramp.enabled) return clampBpm(baseBpm);
  const start = clampBpm(ramp.startBpm);
  const target = clampBpm(ramp.targetBpm);
  const step = Math.max(1, Math.abs(Math.round(ramp.stepBpm)));
  const interval = Math.max(1, Math.trunc(ramp.everyNMeasures));

  const stepsCompleted = Math.floor(Math.max(0, measureIndex) / interval);
  if (target >= start) {
    return clampBpm(Math.min(target, start + stepsCompleted * step));
  }
  return clampBpm(Math.max(target, start - stepsCompleted * step));
}

/**
 * Computes smoothed Tap Tempo BPM from recent tap timestamps (ms).
 */
export function computeTapTempoBpm(timestampsMs: readonly number[]): number | null {
  if (timestampsMs.length < 2) return null;
  let totalDelta = 0;
  let count = 0;
  for (let i = 1; i < timestampsMs.length; i++) {
    const delta = timestampsMs[i] - timestampsMs[i - 1];
    if (delta > 120 && delta < 3200) {
      totalDelta += delta;
      count++;
    }
  }
  if (count === 0) return null;
  const avgMs = totalDelta / count;
  return clampBpm(60000 / avgMs);
}

// --- Short Text Pattern Serialization (Import / Export) ---

const TIMBRE_TO_CHAR: Record<DrumTimbre, string> = {
  kick: 'K',
  snare: 'S',
  hihat: 'H',
  tom: 'T',
  rimshot: 'R',
  rest: '.',
};

const CHAR_TO_TIMBRE: Record<string, DrumTimbre> = {
  K: 'kick',
  S: 'snare',
  H: 'hihat',
  T: 'tom',
  R: 'rimshot',
  '.': 'rest',
};

export interface SerializedPatternData {
  timeSignature: TimeSignature;
  bpm: number;
  blocks: RhythmBlock[];
}

/**
 * Exports current pattern to a compact human-readable text code.
 * Example: `MPW1|4/4|120|1:K!|1:H!,H|2:K!,S,T`
 */
export function serializeRhythmPattern(data: SerializedPatternData): string {
  const sig = `${data.timeSignature.numerator}/${data.timeSignature.denominator}`;
  const bpm = clampBpm(data.bpm);
  const blockTokens = data.blocks.map((b) => {
    const subs = b.subdivisions
      .map((t, i) => `${TIMBRE_TO_CHAR[t]}${b.accents[i] && t !== 'rest' ? '!' : ''}`)
      .join(',');
    return `${b.beatsDuration}:${subs}`;
  });
  return ['MPW1', sig, String(bpm), ...blockTokens].join('|');
}

/**
 * Imports a pattern from either the compact `MPW1|...` text code OR JSON format.
 */
export function deserializeRhythmPattern(rawText: string): SerializedPatternData | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  // Support JSON input as well
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Partial<SerializedPatternData>;
      if (
        !parsed.timeSignature ||
        typeof parsed.timeSignature.numerator !== 'number' ||
        (parsed.timeSignature.denominator !== 4 && parsed.timeSignature.denominator !== 8) ||
        !Array.isArray(parsed.blocks)
      ) {
        return null;
      }
      const timeSignature: TimeSignature = {
        numerator: Math.max(1, Math.min(16, Math.trunc(parsed.timeSignature.numerator))),
        denominator: parsed.timeSignature.denominator,
      };
      const bpm = clampBpm(typeof parsed.bpm === 'number' ? parsed.bpm : METRONOME_BPM_DEFAULT);
      const blocks: RhythmBlock[] = parsed.blocks
        .filter((b) => b && typeof b.beatsDuration === 'number' && Array.isArray(b.subdivisions))
        .map((b) => ({
          id: createBlockId(),
          templateId: typeof b.templateId === 'string' ? b.templateId : 'custom',
          labelKey: typeof b.labelKey === 'string' ? b.labelKey : 'rhythm.template.quarter1',
          beatsDuration: Math.max(0.25, b.beatsDuration),
          subdivisions: b.subdivisions.map((s) =>
            s in TIMBRE_TO_CHAR ? (s as DrumTimbre) : 'rimshot',
          ),
          accents: b.subdivisions.map((_, idx) => Boolean(b.accents?.[idx])),
        }));
      return {
        timeSignature,
        bpm,
        blocks: trimBlocksToMeasureBeats(blocks, getMeasureTotalBeats(timeSignature)),
      };
    } catch {
      return null;
    }
  }

  // Compact MPW1 text format
  const parts = trimmed.split('|');
  if (parts.length < 3 || parts[0] !== 'MPW1') return null;

  const sigMatch = /^(\d+)\/(4|8)$/.exec(parts[1]);
  if (!sigMatch) return null;

  const numerator = Math.max(1, Math.min(16, Number(sigMatch[1])));
  const denominator = Number(sigMatch[2]) as 4 | 8;
  const timeSignature: TimeSignature = { numerator, denominator };
  const bpm = clampBpm(Number(parts[2]));

  const blocks: RhythmBlock[] = [];
  for (let i = 3; i < parts.length; i++) {
    const token = parts[i].trim();
    if (!token) continue;
    const colonIdx = token.indexOf(':');
    if (colonIdx <= 0) return null;
    const beatsDuration = Number(token.slice(0, colonIdx));
    if (!Number.isFinite(beatsDuration) || beatsDuration <= 0) return null;

    const rawSubs = token.slice(colonIdx + 1).split(',');
    const subdivisions: DrumTimbre[] = [];
    const accents: boolean[] = [];

    for (const rawSub of rawSubs) {
      const s = rawSub.trim();
      if (!s) return null;
      const isAccented = s.endsWith('!');
      const char = (isAccented ? s.slice(0, -1) : s).toUpperCase();
      const timbre = CHAR_TO_TIMBRE[char];
      if (!timbre) return null;
      subdivisions.push(timbre);
      accents.push(isAccented && timbre !== 'rest');
    }

    blocks.push({
      id: createBlockId(),
      templateId: 'custom',
      labelKey: 'rhythm.template.quarter1',
      beatsDuration,
      subdivisions,
      accents,
    });
  }

  return {
    timeSignature,
    bpm,
    blocks: trimBlocksToMeasureBeats(blocks, getMeasureTotalBeats(timeSignature)),
  };
}
