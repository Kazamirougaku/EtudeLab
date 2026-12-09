import {
  METRONOME_BPM_DEFAULT,
  PLAYABLE_DRUM_TIMBRES,
  appendTemplateBlock,
  clampBpm,
  computeMeasureBpm,
  computeTapTempoBpm,
  createDefaultMeasureBlocks,
  cycleSubdivisionTimbre,
  deserializeRhythmPattern,
  expandMeasureEvents,
  getMeasureTotalBeats,
  insertTemplateBlockAt,
  removeRhythmBlock,
  serializeRhythmPattern,
  toggleSubdivisionAccent,
  toggleSubdivisionRest,
  trimBlocksToMeasureBeats,
  type ExpandedBeatEvent,
  type TempoRampConfig,
  type TimeSignature,
} from '../core/rhythm';
import type { DrumTimbre, RhythmBlock } from '../core/types';
import { audioSessionManager } from './audioSessionManager';

export interface MetronomeVisualCue {
  readonly audioTime: number;
  readonly blockId: string;
  readonly subIndex: number;
  readonly beatIndex: number;
  readonly timbre: DrumTimbre;
  readonly accent: boolean;
  readonly measureIndex: number;
  readonly bpm: number;
}

export interface MetronomeStateSnapshot {
  isPlaying: boolean;
  bpm: number;
  activeBpm: number; // reflects Tempo Ramp live BPM
  volume: number;
  timeSignature: TimeSignature;
  blocks: readonly RhythmBlock[];
  tempoRamp: TempoRampConfig;
  currentMeasureIndex: number;
}

type Listener = () => void;
type PlayableTimbre = Exclude<DrumTimbre, 'rest'>;

const LOOKAHEAD_MS = 25;
const SCHEDULE_AHEAD_SEC = 0.1;

/**
 * Web Audio Lookahead Metronome Engine (SPEC v1.1.0 §5F).
 * - JS timer runs every 25ms, scheduling audio events 100ms ahead on audioContext.currentTime.
 * - Dual-track drum voices: attempts to load `public/samples/drums/<timbre>.wav` and
 *   seamlessly falls back to punchy Web Audio synthesized drums when sample files are absent.
 */
class MetronomeEngine {
  private isPlaying = false;
  private bpm = METRONOME_BPM_DEFAULT;
  private activeBpm = METRONOME_BPM_DEFAULT;
  private volume = 0.8;
  private timeSignature: TimeSignature = { numerator: 4, denominator: 4 };
  private blocks: RhythmBlock[] = createDefaultMeasureBlocks({ numerator: 4, denominator: 4 });
  private tempoRamp: TempoRampConfig = {
    enabled: false,
    startBpm: 90,
    targetBpm: 130,
    stepBpm: 5,
    everyNMeasures: 4,
  };

  // Scheduler state
  private timerId: number | null = null;
  private nextEventTime = 0;
  private currentMeasureIndex = 0;
  private currentEventIndex = 0;
  private currentMeasureEvents: ExpandedBeatEvent[] = [];

  // Visual cue queue read at 60fps via rAF (no React jitter)
  private visualQueue: MetronomeVisualCue[] = [];
  private activeVisualCue: MetronomeVisualCue | null = null;

  // Tap tempo buffer
  private tapTimestamps: number[] = [];

  // Dual-track sample buffers & shared noise buffer
  private sampleBuffers = new Map<PlayableTimbre, AudioBuffer>();
  private samplesLoadAttempted = false;
  private noiseBuffer: AudioBuffer | null = null;

  private listeners = new Set<Listener>();
  private snapshot: MetronomeStateSnapshot;

  constructor() {
    this.snapshot = this.buildSnapshot();
  }

  async start(): Promise<void> {
    if (this.isPlaying) return;
    const ctx = await audioSessionManager.unlock();
    void this.tryLoadDrumSamples(ctx);

    this.isPlaying = true;
    this.currentMeasureIndex = 0;
    this.currentEventIndex = 0;
    this.visualQueue = [];
    this.activeVisualCue = null;

    this.activeBpm = computeMeasureBpm(0, this.bpm, this.tempoRamp);
    this.currentMeasureEvents = expandMeasureEvents(
      this.blocks,
      getMeasureTotalBeats(this.timeSignature),
    );
    this.nextEventTime = ctx.currentTime + 0.04;

    audioSessionManager.setSourceActive('metronome', true, () => this.stop());
    this.schedulerTick();
    this.timerId = window.setInterval(() => this.schedulerTick(), LOOKAHEAD_MS);
    this.emit();
  }

  stop(): void {
    if (!this.isPlaying) return;
    this.isPlaying = false;
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    this.visualQueue = [];
    this.activeVisualCue = null;
    this.activeBpm = this.bpm;
    audioSessionManager.setSourceActive('metronome', false);
    this.emit();
  }

  async toggle(): Promise<void> {
    if (this.isPlaying) {
      this.stop();
    } else {
      await this.start();
    }
  }

  // --- Controls ---

  setBpm(bpm: number): void {
    const next = clampBpm(bpm);
    this.bpm = next;
    if (!this.tempoRamp.enabled) {
      this.activeBpm = next;
    }
    this.emit();
  }

  tapTempo(): void {
    const now = performance.now();
    if (
      this.tapTimestamps.length > 0 &&
      now - this.tapTimestamps[this.tapTimestamps.length - 1] > 2800
    ) {
      this.tapTimestamps = [];
    }
    this.tapTimestamps.push(now);
    if (this.tapTimestamps.length > 8) {
      this.tapTimestamps.shift();
    }
    const estimated = computeTapTempoBpm(this.tapTimestamps);
    if (estimated !== null) {
      this.setBpm(estimated);
    }
  }

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    this.emit();
  }

  setTimeSignature(timeSig: TimeSignature): void {
    this.timeSignature = { ...timeSig };
    const maxBeats = getMeasureTotalBeats(timeSig);
    this.blocks = trimBlocksToMeasureBeats(this.blocks, maxBeats);
    if (this.blocks.length === 0) {
      this.blocks = createDefaultMeasureBlocks(timeSig);
    }
    this.refreshLiveMeasureEvents();
    this.emit();
  }

  setTempoRamp(patch: Partial<TempoRampConfig>): void {
    this.tempoRamp = {
      ...this.tempoRamp,
      ...patch,
      startBpm: clampBpm(patch.startBpm ?? this.tempoRamp.startBpm),
      targetBpm: clampBpm(patch.targetBpm ?? this.tempoRamp.targetBpm),
      stepBpm: Math.max(1, Math.min(100, Math.round(patch.stepBpm ?? this.tempoRamp.stepBpm))),
      everyNMeasures: Math.max(
        1,
        Math.min(64, Math.trunc(patch.everyNMeasures ?? this.tempoRamp.everyNMeasures)),
      ),
    };
    if (!this.isPlaying) {
      this.activeBpm = this.tempoRamp.enabled ? this.tempoRamp.startBpm : this.bpm;
    }
    this.emit();
  }

  // --- Rhythm Block Editing ---

  appendTemplate(templateId: string): void {
    this.blocks = appendTemplateBlock(
      this.blocks,
      templateId,
      getMeasureTotalBeats(this.timeSignature),
    );
    this.refreshLiveMeasureEvents();
    this.emit();
  }

  insertTemplateAt(index: number, templateId: string): void {
    this.blocks = insertTemplateBlockAt(
      this.blocks,
      index,
      templateId,
      getMeasureTotalBeats(this.timeSignature),
    );
    this.refreshLiveMeasureEvents();
    this.emit();
  }

  cycleNoteTimbre(blockId: string, subIndex: number): void {
    this.blocks = cycleSubdivisionTimbre(this.blocks, blockId, subIndex);
    this.refreshLiveMeasureEvents();
    this.emit();
  }

  toggleNoteAccent(blockId: string, subIndex: number): void {
    this.blocks = toggleSubdivisionAccent(this.blocks, blockId, subIndex);
    this.refreshLiveMeasureEvents();
    this.emit();
  }

  toggleNoteRest(blockId: string, subIndex: number): void {
    this.blocks = toggleSubdivisionRest(this.blocks, blockId, subIndex);
    this.refreshLiveMeasureEvents();
    this.emit();
  }

  deleteBlock(blockId: string): void {
    this.blocks = removeRhythmBlock(this.blocks, blockId);
    this.refreshLiveMeasureEvents();
    this.emit();
  }

  clearMeasure(): void {
    this.blocks = [];
    this.refreshLiveMeasureEvents();
    this.emit();
  }

  resetDefaultMeasure(): void {
    this.blocks = createDefaultMeasureBlocks(this.timeSignature);
    this.refreshLiveMeasureEvents();
    this.emit();
  }

  exportPatternText(): string {
    return serializeRhythmPattern({
      timeSignature: this.timeSignature,
      bpm: this.bpm,
      blocks: this.blocks,
    });
  }

  importPatternText(raw: string): boolean {
    const parsed = deserializeRhythmPattern(raw);
    if (!parsed) return false;
    this.timeSignature = parsed.timeSignature;
    this.bpm = parsed.bpm;
    if (!this.tempoRamp.enabled) this.activeBpm = parsed.bpm;
    this.blocks = parsed.blocks;
    this.refreshLiveMeasureEvents();
    this.emit();
    return true;
  }

  /**
   * Called at 60fps by MetronomePanel rAF loop to get the exact active visual beat cue
   * synchronized to audioContext.currentTime.
   */
  pollVisualCue(): MetronomeVisualCue | null {
    if (!this.isPlaying) return null;
    const ctx = audioSessionManager.getContext();
    const now = ctx.currentTime;

    while (this.visualQueue.length > 0 && this.visualQueue[0].audioTime <= now) {
      this.activeVisualCue = this.visualQueue.shift() ?? null;
    }
    return this.activeVisualCue;
  }

  // --- Core Lookahead Scheduler ---

  private refreshLiveMeasureEvents(): void {
    const events = expandMeasureEvents(this.blocks, getMeasureTotalBeats(this.timeSignature));
    this.currentMeasureEvents = events;
    if (this.currentEventIndex >= events.length) {
      this.currentEventIndex = 0;
    }
  }

  private schedulerTick(): void {
    if (!this.isPlaying) return;
    const ctx = audioSessionManager.getContext();

    // Prevent catch-up flood if browser tab was backgrounded
    if (this.nextEventTime < ctx.currentTime - 0.15) {
      this.nextEventTime = ctx.currentTime + 0.02;
    }

    while (this.nextEventTime < ctx.currentTime + SCHEDULE_AHEAD_SEC) {
      if (this.currentMeasureEvents.length === 0) {
        this.currentMeasureEvents = expandMeasureEvents(
          this.blocks,
          getMeasureTotalBeats(this.timeSignature),
        );
      }

      const ev = this.currentMeasureEvents[this.currentEventIndex];
      const measureBpm = computeMeasureBpm(
        this.currentMeasureIndex,
        this.bpm,
        this.tempoRamp,
      );

      if (measureBpm !== this.activeBpm) {
        this.activeBpm = measureBpm;
        this.emit();
      }

      const secPerBeat = 60 / measureBpm;

      if (ev.timbre !== 'rest') {
        this.scheduleDrumVoice(ctx, ev.timbre, this.nextEventTime, ev.accent);
      }

      this.visualQueue.push({
        audioTime: this.nextEventTime,
        blockId: ev.blockId,
        subIndex: ev.subIndex,
        beatIndex: Math.floor(ev.beatOffset + 1e-4),
        timbre: ev.timbre,
        accent: ev.accent,
        measureIndex: this.currentMeasureIndex,
        bpm: measureBpm,
      });

      this.nextEventTime += ev.durationBeats * secPerBeat;
      this.currentEventIndex++;

      if (this.currentEventIndex >= this.currentMeasureEvents.length) {
        this.currentEventIndex = 0;
        this.currentMeasureIndex++;
        this.currentMeasureEvents = expandMeasureEvents(
          this.blocks,
          getMeasureTotalBeats(this.timeSignature),
        );
        this.emit();
      }
    }
  }

  // --- Dual-Track Drum Sample Loader & Web Audio Synthesis Fallback ---

  private async tryLoadDrumSamples(ctx: AudioContext): Promise<void> {
    if (this.samplesLoadAttempted) return;
    this.samplesLoadAttempted = true;

    const baseUrl = import.meta.env.BASE_URL || './';
    const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;

    try {
      const manifestRes = await fetch(`${normalizedBase}samples/manifest.json`);
      if (!manifestRes.ok) return;
      const manifest = (await manifestRes.json()) as { drums?: Record<string, string> };
      const drumMap = manifest.drums ?? {};

      await Promise.all(
        PLAYABLE_DRUM_TIMBRES.map(async (timbre) => {
          const relPath = drumMap[timbre];
          if (!relPath) return;
          try {
            const res = await fetch(`${normalizedBase}samples/drums/${relPath}`);
            if (!res.ok) return;
            const arr = await res.arrayBuffer();
            const decoded = await ctx.decodeAudioData(arr);
            this.sampleBuffers.set(timbre, decoded);
          } catch {
            // Silently fall back to Web Audio synth voice
          }
        }),
      );
    } catch {
      // Silently use Web Audio synth voices
    }
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (!this.noiseBuffer || this.noiseBuffer.sampleRate !== ctx.sampleRate) {
      const len = Math.floor(ctx.sampleRate * 0.4);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buf;
    }
    return this.noiseBuffer;
  }

  private scheduleDrumVoice(
    ctx: AudioContext,
    timbre: PlayableTimbre,
    time: number,
    accent: boolean,
  ): void {
    const level = this.volume * (accent ? 1.0 : 0.62);
    if (level <= 0.001) return;

    // Priority 1: One-shot sample from public/samples/drums/ if loaded
    const sample = this.sampleBuffers.get(timbre);
    if (sample) {
      const src = ctx.createBufferSource();
      src.buffer = sample;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(level, time);
      src.connect(gain);
      gain.connect(ctx.destination);
      src.start(time);
      return;
    }

    // Priority 2: High-precision Web Audio synthesized drum voices
    switch (timbre) {
      case 'kick':
        this.synthKick(ctx, time, level, accent);
        break;
      case 'snare':
        this.synthSnare(ctx, time, level, accent);
        break;
      case 'hihat':
        this.synthHihat(ctx, time, level, accent);
        break;
      case 'tom':
        this.synthTom(ctx, time, level, accent);
        break;
      case 'rimshot':
        this.synthRimshot(ctx, time, level, accent);
        break;
    }
  }

  private synthKick(ctx: AudioContext, time: number, level: number, accent: boolean): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(accent ? 165 : 145, time);
    osc.frequency.exponentialRampToValueAtTime(46, time + 0.07);

    gain.gain.setValueAtTime(level * 0.95, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.22);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(time);
    osc.stop(time + 0.24);
  }

  private synthSnare(ctx: AudioContext, time: number, level: number, accent: boolean): void {
    // Noise snap
    const noise = ctx.createBufferSource();
    noise.buffer = this.getNoiseBuffer(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(accent ? 2100 : 1750, time);
    filter.Q.setValueAtTime(0.9, time);
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(level * 0.65, time);
    nGain.gain.exponentialRampToValueAtTime(0.001, time + 0.14);
    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(ctx.destination);
    noise.start(time);
    noise.stop(time + 0.16);

    // Drum body tone
    const body = ctx.createOscillator();
    body.type = 'triangle';
    body.frequency.setValueAtTime(195, time);
    body.frequency.exponentialRampToValueAtTime(115, time + 0.06);
    const bGain = ctx.createGain();
    bGain.gain.setValueAtTime(level * 0.45, time);
    bGain.gain.exponentialRampToValueAtTime(0.001, time + 0.08);
    body.connect(bGain);
    bGain.connect(ctx.destination);
    body.start(time);
    body.stop(time + 0.09);
  }

  private synthHihat(ctx: AudioContext, time: number, level: number, accent: boolean): void {
    const noise = ctx.createBufferSource();
    noise.buffer = this.getNoiseBuffer(ctx);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(7400, time);
    const gain = ctx.createGain();
    const decay = accent ? 0.085 : 0.048;
    gain.gain.setValueAtTime(level * 0.45, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + decay);
    noise.connect(hp);
    hp.connect(gain);
    gain.connect(ctx.destination);
    noise.start(time);
    noise.stop(time + decay + 0.01);
  }

  private synthTom(ctx: AudioContext, time: number, level: number, accent: boolean): void {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(accent ? 235 : 205, time);
    osc.frequency.exponentialRampToValueAtTime(102, time + 0.13);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(level * 0.78, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.16);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(time);
    osc.stop(time + 0.18);
  }

  private synthRimshot(ctx: AudioContext, time: number, level: number, accent: boolean): void {
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc1.type = 'triangle';
    osc2.type = 'sine';
    osc1.frequency.setValueAtTime(accent ? 1760 : 1380, time);
    osc2.frequency.setValueAtTime(accent ? 880 : 690, time);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(level * 0.65, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.038);

    osc1.connect(gain);
    osc2.connect(gain);
    gain.connect(ctx.destination);
    osc1.start(time);
    osc2.start(time);
    osc1.stop(time + 0.045);
    osc2.stop(time + 0.045);
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): MetronomeStateSnapshot => this.snapshot;

  private buildSnapshot(): MetronomeStateSnapshot {
    return {
      isPlaying: this.isPlaying,
      bpm: this.bpm,
      activeBpm: this.activeBpm,
      volume: this.volume,
      timeSignature: this.timeSignature,
      blocks: this.blocks,
      tempoRamp: this.tempoRamp,
      currentMeasureIndex: this.currentMeasureIndex,
    };
  }

  private emit(): void {
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export const metronomeEngine = new MetronomeEngine();
