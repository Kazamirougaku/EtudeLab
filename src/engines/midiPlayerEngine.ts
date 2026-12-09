import { Midi } from '@tonejs/midi';
import {
  MIDI_SPEED_MAX,
  MIDI_SPEED_MIN,
  createDemoModulationSequence,
  detectMelodyTrackIndex,
  resolveMidiNoteTuning,
  scanKeyMarkers,
} from '../core/midi';
import { midiToFrequencyHz } from '../core/tuning';
import {
  normalizePitchClass,
  type KeyMarker,
  type MidiTrackInfo,
  type NoteEvent,
  type NoteSequence,
  type TuningConfig,
} from '../core/types';
import { audioSessionManager } from './audioSessionManager';
import { createBreathNoiseBuffer, getFlutePeriodicWave } from './droneEngine';

export type MidiTimbre = 'flute' | 'piano';

export interface ActiveMidiNoteInfo {
  note: NoteEvent;
  soundingMidi: number;
  frequencyHz: number;
  tuning: TuningConfig;
}

export interface MidiPlayerSnapshot {
  sequence: NoteSequence | null;
  durationSec: number;
  totalMeasures: number;
  isPlaying: boolean;
  timbre: MidiTimbre;
  speed: number; // 0.5 ~ 3.0
  semitones: number; // -12 ~ +12
  fineCents: number; // -50 ~ +50
  volume: number; // 0 ~ 1
  dynamicJustIntonation: boolean;
  scoreKey: number;
  errorMessage: string | null;
}

type Listener = () => void;

const LOOKAHEAD_MS = 25;
const SCHEDULE_AHEAD_SEC = 0.14;

const PIANO_SAMPLE_POINTS: readonly { name: string; midi: number }[] = [
  { name: 'C3', midi: 48 },
  { name: 'Fs3', midi: 54 },
  { name: 'C4', midi: 60 },
  { name: 'Fs4', midi: 66 },
  { name: 'C5', midi: 72 },
  { name: 'Fs5', midi: 78 },
];

class MidiPlayerEngine {
  private sequence: NoteSequence | null = null;
  private allTrackNotes: NoteEvent[][] = [];
  private durationSec = 0;
  private totalMeasures = 1;

  private isPlaying = false;
  private timbre: MidiTimbre = 'flute';
  private speed = 1.0;
  private semitones = 0;
  private fineCents = 0;
  private volume = 0.72;
  private dynamicJustIntonation = false;
  private scoreKey = 0;
  private errorMessage: string | null = null;

  private tuningConfig: TuningConfig = {
    temperament: '12-tet',
    a4Hz: 440,
    tonicPitchClass: 0,
  };

  // Playback cursor & Lookahead scheduler state
  private songAnchorSec = 0;
  private audioAnchorSec = 0;
  private nextNoteIndex = 0;
  private timerId: number | null = null;
  private activeStopCallbacks = new Set<() => void>();

  // Shared synthesis / sample caches
  private breathBuffer: AudioBuffer | null = null;
  private pianoSamples = new Map<number, AudioBuffer>();
  private pianoSamplesAttempted = false;

  private listeners = new Set<Listener>();
  private snapshot: MidiPlayerSnapshot;

  constructor() {
    this.snapshot = this.buildSnapshot();
  }

  setTuningConfig(config: TuningConfig): void {
    const prevTemp = this.tuningConfig.temperament;
    this.tuningConfig = { ...config };

    // SPEC v1.1.1 §4: Dynamic Adaptive Just Intonation is linked to global temperament
    if (config.temperament === 'just-intonation' && prevTemp !== 'just-intonation') {
      this.dynamicJustIntonation = true;
    } else if (config.temperament !== 'just-intonation') {
      this.dynamicJustIntonation = false;
    }
    this.emit();
  }

  /**
   * Loads and parses a standard .mid / .midi File via @tonejs/midi,
   * auto-selects the melody track, and executes offline Krumhansl-Schmuckler key scanning.
   */
  async loadMidiFile(file: File): Promise<void> {
    this.stop();
    this.errorMessage = null;

    try {
      const arrayBuf = await file.arrayBuffer();
      const midi = new Midi(arrayBuf);
      const bpm = Math.round(midi.header.tempos[0]?.bpm ?? 120);
      const ppq = Math.max(1, midi.header.ppq || 480);
      const ts = midi.header.timeSignatures[0]?.timeSignature ?? [4, 4];
      const beatsPerMeasure = Math.max(1, ts[0] * (4 / (ts[1] || 4)));
      const ticksPerMeasure = ppq * beatsPerMeasure;

      const tracks: MidiTrackInfo[] = [];
      const trackNotesList: NoteEvent[][] = [];

      midi.tracks.forEach((tr, index) => {
        const isPercussion = tr.channel === 9 || tr.instrument.percussion;
        const notes: NoteEvent[] = tr.notes
          .map((n) => ({
            midi: n.midi,
            startSec: n.time,
            durationSec: Math.max(0.05, n.duration),
            velocity: Math.max(0.05, Math.min(1, n.velocity)),
            measureIndex: Math.max(0, Math.floor(n.ticks / ticksPerMeasure)),
          }))
          .sort((a, b) => a.startSec - b.startSec || b.midi - a.midi);

        tracks.push({
          index,
          name: tr.name || `Track ${index + 1}`,
          instrumentName: tr.instrument.name || (isPercussion ? 'percussion' : 'instrument'),
          channel: tr.channel,
          isPercussion,
          noteCount: notes.length,
        });
        trackNotesList.push(notes);
      });

      const nonEmpty = tracks.some((t) => t.noteCount > 0);
      if (!nonEmpty) {
        this.errorMessage = 'MIDI file contains no playable notes.';
        this.emit();
        return;
      }

      const selectedTrackIndex = detectMelodyTrackIndex(tracks, trackNotesList);
      const selectedNotes = trackNotesList[selectedTrackIndex] ?? [];
      const keyMarkers = scanKeyMarkers(selectedNotes);

      this.allTrackNotes = trackNotesList;
      this.sequence = {
        name: file.name,
        bpm,
        selectedTrackIndex,
        tracks,
        notes: selectedNotes,
        keyMarkers,
      };
      this.scoreKey = keyMarkers[0]?.tonicPitchClass ?? 0;
      this.recomputeSequenceExtents();
      this.emit();
    } catch (err) {
      this.errorMessage = err instanceof Error ? err.message : 'Failed to parse MIDI file';
      this.emit();
    }
  }

  /**
   * Loads the built-in 8-measure C Major -> D Major modulating demo sequence.
   */
  loadDemoSequence(): void {
    this.stop();
    this.errorMessage = null;
    const demo = createDemoModulationSequence();
    this.allTrackNotes = [demo.notes];
    this.sequence = demo;
    this.scoreKey = demo.keyMarkers[0]?.tonicPitchClass ?? 0;
    this.semitones = 0;
    this.fineCents = 0;
    this.speed = 1.0;
    this.recomputeSequenceExtents();
    this.emit();
  }

  selectTrack(trackIndex: number): void {
    if (!this.sequence) return;
    if (trackIndex < 0 || trackIndex >= this.allTrackNotes.length) return;

    const wasPlaying = this.isPlaying;
    this.pause();

    const notes = this.allTrackNotes[trackIndex] ?? [];
    const keyMarkers = scanKeyMarkers(notes);
    this.sequence = {
      ...this.sequence,
      selectedTrackIndex: trackIndex,
      notes,
      keyMarkers,
    };
    this.scoreKey = keyMarkers[0]?.tonicPitchClass ?? 0;
    this.songAnchorSec = 0;
    this.recomputeSequenceExtents();
    this.emit();

    if (wasPlaying) {
      void this.play();
    }
  }

  // --- Key Markers Manual Editing ---

  updateKeyMarker(
    index: number,
    patch: Partial<Pick<KeyMarker, 'tonicPitchClass' | 'mode' | 'measureIndex'>>,
  ): void {
    if (!this.sequence) return;
    const next = this.sequence.keyMarkers.map((m, i) => {
      if (i !== index) return m;
      const nextMeasure =
        i === 0
          ? 0
          : Math.max(0, Math.min(this.totalMeasures - 1, patch.measureIndex ?? m.measureIndex));
      return {
        ...m,
        measureIndex: nextMeasure,
        tonicPitchClass:
          patch.tonicPitchClass !== undefined
            ? normalizePitchClass(patch.tonicPitchClass)
            : m.tonicPitchClass,
        mode: patch.mode ?? m.mode,
      };
    });
    next.sort((a, b) => a.measureIndex - b.measureIndex);
    this.sequence = { ...this.sequence, keyMarkers: next };
    if (index === 0) {
      this.scoreKey = next[0]?.tonicPitchClass ?? 0;
    }
    this.emit();
  }

  addKeyMarker(measureIndex: number, tonicPitchClass: number, mode: 'major' | 'minor'): void {
    if (!this.sequence) return;
    const clampedM = Math.max(0, Math.min(this.totalMeasures - 1, Math.trunc(measureIndex)));
    const matchingNote = this.sequence.notes.find((n) => n.measureIndex >= clampedM);
    const startSec = matchingNote?.startSec ?? 0;

    // Replace existing marker on same measure or insert new
    const filtered = this.sequence.keyMarkers.filter((m) => m.measureIndex !== clampedM);
    const next: KeyMarker[] = [
      ...filtered,
      {
        measureIndex: clampedM,
        startSec,
        tonicPitchClass: normalizePitchClass(tonicPitchClass),
        mode,
      },
    ].sort((a, b) => a.measureIndex - b.measureIndex);

    this.sequence = { ...this.sequence, keyMarkers: next };
    this.emit();
  }

  removeKeyMarker(index: number): void {
    if (!this.sequence || index <= 0 || index >= this.sequence.keyMarkers.length) return;
    const next = this.sequence.keyMarkers.filter((_, i) => i !== index);
    this.sequence = { ...this.sequence, keyMarkers: next };
    this.emit();
  }

  rescanKeyMarkers(): void {
    if (!this.sequence) return;
    const keyMarkers = scanKeyMarkers(this.sequence.notes);
    this.sequence = { ...this.sequence, keyMarkers };
    this.scoreKey = keyMarkers[0]?.tonicPitchClass ?? 0;
    this.emit();
  }

  // --- Transport Controls ---

  async play(): Promise<void> {
    if (!this.sequence || this.sequence.notes.length === 0 || this.isPlaying) return;
    const ctx = await audioSessionManager.unlock();
    void this.tryLoadPianoSamples(ctx);

    if (this.songAnchorSec >= this.durationSec - 0.05) {
      this.songAnchorSec = 0;
    }

    this.audioAnchorSec = ctx.currentTime + 0.04;
    this.nextNoteIndex = this.findFirstNoteIndexAt(this.songAnchorSec);
    this.isPlaying = true;
    audioSessionManager.setSourceActive('midi', true, () => this.pause());

    this.schedulerTick();
    this.timerId = window.setInterval(() => this.schedulerTick(), LOOKAHEAD_MS);
    this.emit();
  }

  pause(): void {
    if (!this.isPlaying) return;
    this.songAnchorSec = this.getPlaybackTimeSec();
    this.isPlaying = false;
    this.stopSchedulerAndVoices();
    audioSessionManager.setSourceActive('midi', false);
    this.emit();
  }

  stop(): void {
    this.isPlaying = false;
    this.songAnchorSec = 0;
    this.nextNoteIndex = 0;
    this.stopSchedulerAndVoices();
    audioSessionManager.setSourceActive('midi', false);
    this.emit();
  }

  async togglePlay(): Promise<void> {
    if (this.isPlaying) {
      this.pause();
    } else {
      await this.play();
    }
  }

  seek(targetSec: number): void {
    if (!this.sequence) return;
    const clamped = Math.max(0, Math.min(this.durationSec, targetSec));
    const wasPlaying = this.isPlaying;
    if (wasPlaying) {
      this.stopSchedulerAndVoices();
    }
    this.songAnchorSec = clamped;
    this.nextNoteIndex = this.findFirstNoteIndexAt(clamped);

    if (wasPlaying) {
      const ctx = audioSessionManager.getContext();
      this.audioAnchorSec = ctx.currentTime + 0.03;
      this.schedulerTick();
      this.timerId = window.setInterval(() => this.schedulerTick(), LOOKAHEAD_MS);
    }
  }

  // --- Playback Parameter Setters ---

  setTimbre(timbre: MidiTimbre): void {
    if (this.timbre === timbre) return;
    this.timbre = timbre;
    this.emit();
  }

  setSpeed(speed: number): void {
    const clamped = Math.max(
      MIDI_SPEED_MIN,
      Math.min(MIDI_SPEED_MAX, Math.round(speed * 100) / 100),
    );
    if (this.speed === clamped) return;

    if (this.isPlaying) {
      // Preserve exact song position seamlessly while changing playback rate
      const ctx = audioSessionManager.getContext();
      this.songAnchorSec = this.getPlaybackTimeSec();
      this.audioAnchorSec = ctx.currentTime;
    }
    this.speed = clamped;
    this.emit();
  }

  setSemitones(semitones: number): void {
    const clamped = Math.max(-12, Math.min(12, Math.trunc(semitones)));
    if (this.semitones === clamped) return;
    this.semitones = clamped;
    this.emit();
  }

  setFineCents(fineCents: number): void {
    const clamped = Math.max(-50, Math.min(50, Math.round(fineCents)));
    if (this.fineCents === clamped) return;
    this.fineCents = clamped;
    this.emit();
  }

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    this.emit();
  }

  setDynamicJustIntonation(enabled: boolean): void {
    // Only allow enabling Dynamic JI when global temperament is 'just-intonation' (SPEC v1.1.1 §4)
    const next = this.tuningConfig.temperament === 'just-intonation' ? enabled : false;
    if (this.dynamicJustIntonation === next) return;
    this.dynamicJustIntonation = next;
    this.emit();
  }

  setScoreKey(key: number): void {
    this.scoreKey = normalizePitchClass(key);
    this.emit();
  }

  // --- High-Frequency Getters for 60fps Highlight Bar ---

  getPlaybackTimeSec(): number {
    if (!this.isPlaying) return this.songAnchorSec;
    const ctx = audioSessionManager.getContext();
    const elapsedReal = Math.max(0, ctx.currentTime - this.audioAnchorSec);
    return Math.min(this.durationSec, this.songAnchorSec + elapsedReal * this.speed);
  }

  /**
   * Returns the highest currently sounding note at the live playhead (for Live Highlight Bar).
   */
  getActiveTopNote(): ActiveMidiNoteInfo | null {
    if (!this.sequence || this.sequence.notes.length === 0) return null;
    const t = this.getPlaybackTimeSec();
    let best: NoteEvent | null = null;

    for (let i = 0; i < this.sequence.notes.length; i++) {
      const n = this.sequence.notes[i];
      if (n.startSec > t) break;
      if (n.startSec + n.durationSec >= t) {
        if (!best || n.midi > best.midi) {
          best = n;
        }
      }
    }

    if (!best) return null;
    const soundingMidi = Math.max(21, Math.min(108, best.midi + this.semitones));
    const effectiveDynamicJi =
      this.dynamicJustIntonation && this.tuningConfig.temperament === 'just-intonation';
    const tuning = resolveMidiNoteTuning(
      best.measureIndex,
      this.tuningConfig,
      effectiveDynamicJi,
      this.sequence.keyMarkers,
      this.semitones,
    );
    const freqHz =
      midiToFrequencyHz(soundingMidi, tuning) * Math.pow(2, this.fineCents / 1200);

    return { note: best, soundingMidi, frequencyHz: freqHz, tuning };
  }

  // --- Core Lookahead Note Scheduler ---

  private schedulerTick(): void {
    if (!this.isPlaying || !this.sequence) return;
    const ctx = audioSessionManager.getContext();
    const notes = this.sequence.notes;
    const nowSong = this.getPlaybackTimeSec();

    if (nowSong >= this.durationSec && this.nextNoteIndex >= notes.length) {
      this.stop();
      return;
    }

    const horizonAudioTime = ctx.currentTime + SCHEDULE_AHEAD_SEC;

    while (this.nextNoteIndex < notes.length) {
      const note = notes[this.nextNoteIndex];
      const scheduledAudioTime =
        this.audioAnchorSec + (note.startSec - this.songAnchorSec) / this.speed;

      if (scheduledAudioTime > horizonAudioTime) {
        break;
      }

      if (scheduledAudioTime >= ctx.currentTime - 0.05) {
        const startAt = Math.max(ctx.currentTime + 0.005, scheduledAudioTime);
        const scaledDur = Math.max(0.05, note.durationSec / this.speed);
        this.scheduleNoteVoice(ctx, note, startAt, scaledDur);
      }

      this.nextNoteIndex++;
    }
  }

  private scheduleNoteVoice(
    ctx: AudioContext,
    note: NoteEvent,
    startTime: number,
    durationSec: number,
  ): void {
    if (!this.sequence) return;

    const soundingMidi = Math.max(21, Math.min(108, note.midi + this.semitones));
    const effectiveDynamicJi =
      this.dynamicJustIntonation && this.tuningConfig.temperament === 'just-intonation';
    const tuning = resolveMidiNoteTuning(
      note.measureIndex,
      this.tuningConfig,
      effectiveDynamicJi,
      this.sequence.keyMarkers,
      this.semitones,
    );
    const freqHz =
      midiToFrequencyHz(soundingMidi, tuning) * Math.pow(2, this.fineCents / 1200);
    const velGain = this.volume * (0.25 + 0.75 * note.velocity) * 0.42;
    if (velGain <= 0.001) return;

    if (this.timbre === 'flute') {
      this.playFluteNote(ctx, freqHz, startTime, durationSec, velGain);
    } else {
      this.playPianoNote(ctx, soundingMidi, freqHz, startTime, durationSec, velGain);
    }
  }

  // --- Flute Voice (Directly Reusing DroneEngine Additive Synthesis) ---

  private playFluteNote(
    ctx: AudioContext,
    freqHz: number,
    startTime: number,
    durationSec: number,
    peakGain: number,
  ): void {
    const attack = Math.min(0.045, durationSec * 0.25);
    const release = 0.075;
    const endTime = startTime + durationSec;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peakGain, startTime + attack);
    env.gain.setValueAtTime(peakGain * 0.9, Math.max(startTime + attack, endTime - 0.02));
    env.gain.exponentialRampToValueAtTime(0.0001, endTime + release);
    env.connect(ctx.destination);

    const osc = ctx.createOscillator();
    osc.setPeriodicWave(getFlutePeriodicWave(ctx));
    osc.frequency.setValueAtTime(freqHz, startTime);

    const toneFilter = ctx.createBiquadFilter();
    toneFilter.type = 'lowpass';
    toneFilter.frequency.setValueAtTime(Math.min(5400, Math.max(1400, freqHz * 4.5)), startTime);
    osc.connect(toneFilter);
    toneFilter.connect(env);

    // Gentle vibrato for longer sustained notes
    let lfo: OscillatorNode | null = null;
    if (durationSec >= 0.35) {
      lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(5.2, startTime);
      const lfoGain = ctx.createGain();
      lfoGain.gain.setValueAtTime(0, startTime);
      lfoGain.gain.linearRampToValueAtTime(4.2, startTime + Math.min(0.25, durationSec * 0.5));
      lfo.connect(lfoGain);
      lfoGain.connect(osc.detune);
      lfo.start(startTime);
      lfo.stop(endTime + release + 0.02);
    }

    // Subtle breath transient
    if (!this.breathBuffer || this.breathBuffer.sampleRate !== ctx.sampleRate) {
      this.breathBuffer = createBreathNoiseBuffer(ctx);
    }
    const noise = ctx.createBufferSource();
    noise.buffer = this.breathBuffer;
    noise.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(Math.min(3400, Math.max(800, freqHz * 2.2)), startTime);
    bp.Q.setValueAtTime(2.6, startTime);
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.032, startTime);
    noise.connect(bp);
    bp.connect(nGain);
    nGain.connect(env);

    osc.start(startTime);
    noise.start(startTime);
    osc.stop(endTime + release + 0.02);
    noise.stop(endTime + release + 0.02);

    const stopNow = () => {
      try {
        const now = ctx.currentTime;
        env.gain.cancelScheduledValues(now);
        env.gain.setValueAtTime(Math.max(0.0001, env.gain.value), now);
        env.gain.exponentialRampToValueAtTime(0.0001, now + 0.025);
        osc.stop(now + 0.03);
        noise.stop(now + 0.03);
        lfo?.stop(now + 0.03);
      } catch {
        // Ignore
      }
    };
    this.activeStopCallbacks.add(stopNow);
    osc.onended = () => this.activeStopCallbacks.delete(stopNow);
  }

  // --- Piano Voice (Dual-Track Sample Loader / FM + Multi-Harmonic Synth Fallback) ---

  private async tryLoadPianoSamples(ctx: AudioContext): Promise<void> {
    if (this.pianoSamplesAttempted) return;
    this.pianoSamplesAttempted = true;

    const baseUrl = import.meta.env.BASE_URL || './';
    const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;

    try {
      const manifestRes = await fetch(`${normalizedBase}samples/manifest.json`);
      if (!manifestRes.ok) return;
      const manifest = (await manifestRes.json()) as { piano?: Record<string, string> };
      const pianoMap = manifest.piano ?? {};

      await Promise.all(
        PIANO_SAMPLE_POINTS.map(async (pt) => {
          const relPath = pianoMap[pt.name];
          if (!relPath) return;
          try {
            const res = await fetch(`${normalizedBase}samples/piano/${relPath}`);
            if (!res.ok) return;
            const arr = await res.arrayBuffer();
            const decoded = await ctx.decodeAudioData(arr);
            this.pianoSamples.set(pt.midi, decoded);
          } catch {
            // Silently use Web Audio FM+harmonic piano synth
          }
        }),
      );
    } catch {
      // Silently use Web Audio FM+harmonic piano synth
    }
  }

  private playPianoNote(
    ctx: AudioContext,
    soundingMidi: number,
    freqHz: number,
    startTime: number,
    durationSec: number,
    peakGain: number,
  ): void {
    const release = 0.24;
    const endTime = startTime + durationSec;

    // Priority 1: Multi-point piano sample if available
    if (this.pianoSamples.size > 0) {
      let nearestMidi = 60;
      let bestDist = Infinity;
      for (const sampleMidi of this.pianoSamples.keys()) {
        const dist = Math.abs(sampleMidi - soundingMidi);
        if (dist < bestDist) {
          bestDist = dist;
          nearestMidi = sampleMidi;
        }
      }
      const sampleBuf = this.pianoSamples.get(nearestMidi);
      if (sampleBuf) {
        const sampleBaseHz = 440 * Math.pow(2, (nearestMidi - 69) / 12);
        const src = ctx.createBufferSource();
        src.buffer = sampleBuf;
        src.playbackRate.setValueAtTime(freqHz / sampleBaseHz, startTime);

        const env = ctx.createGain();
        env.gain.setValueAtTime(peakGain * 1.4, startTime);
        env.gain.setValueAtTime(peakGain * 1.1, endTime);
        env.gain.exponentialRampToValueAtTime(0.0001, endTime + release);

        src.connect(env);
        env.connect(ctx.destination);
        src.start(startTime);
        src.stop(endTime + release + 0.03);

        const stopNow = () => {
          try {
            const now = ctx.currentTime;
            env.gain.cancelScheduledValues(now);
            env.gain.setValueAtTime(Math.max(0.0001, env.gain.value), now);
            env.gain.exponentialRampToValueAtTime(0.0001, now + 0.025);
            src.stop(now + 0.03);
          } catch {
            // Ignore
          }
        };
        this.activeStopCallbacks.add(stopNow);
        src.onended = () => this.activeStopCallbacks.delete(stopNow);
        return;
      }
    }

    // Priority 2: Web Audio FM + Multi-Harmonic Piano Synthesis Fallback
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peakGain * 1.15, startTime + 0.006);
    env.gain.exponentialRampToValueAtTime(
      Math.max(0.001, peakGain * 0.42),
      startTime + Math.min(0.35, durationSec * 0.65),
    );
    env.gain.setValueAtTime(Math.max(0.001, peakGain * 0.3), endTime);
    env.gain.exponentialRampToValueAtTime(0.0001, endTime + release);

    // Brightness lowpass filter mimicking piano hammer strike decay
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(Math.min(7200, freqHz * 7), startTime);
    lp.frequency.exponentialRampToValueAtTime(
      Math.max(600, freqHz * 2.1),
      startTime + Math.min(0.45, durationSec + 0.1),
    );
    lp.connect(env);
    env.connect(ctx.destination);

    // Carrier (fundamental) + 2nd harmonic warmth + FM hammer strike modulator
    const carrier = ctx.createOscillator();
    carrier.type = 'triangle';
    carrier.frequency.setValueAtTime(freqHz, startTime);

    const overtone = ctx.createOscillator();
    overtone.type = 'sine';
    overtone.frequency.setValueAtTime(freqHz * 2, startTime);
    const overtoneGain = ctx.createGain();
    overtoneGain.gain.setValueAtTime(0.28, startTime);
    overtoneGain.gain.exponentialRampToValueAtTime(0.04, endTime + release);

    const fmMod = ctx.createOscillator();
    fmMod.type = 'sine';
    fmMod.frequency.setValueAtTime(freqHz * 3, startTime);
    const fmGain = ctx.createGain();
    fmGain.gain.setValueAtTime(freqHz * 0.55, startTime);
    fmGain.gain.exponentialRampToValueAtTime(0.01, startTime + 0.055);
    fmMod.connect(fmGain);
    fmGain.connect(carrier.frequency);

    carrier.connect(lp);
    overtone.connect(overtoneGain);
    overtoneGain.connect(lp);

    const stopAt = endTime + release + 0.03;
    carrier.start(startTime);
    overtone.start(startTime);
    fmMod.start(startTime);
    carrier.stop(stopAt);
    overtone.stop(stopAt);
    fmMod.stop(stopAt);

    const stopNow = () => {
      try {
        const now = ctx.currentTime;
        env.gain.cancelScheduledValues(now);
        env.gain.setValueAtTime(Math.max(0.0001, env.gain.value), now);
        env.gain.exponentialRampToValueAtTime(0.0001, now + 0.025);
        carrier.stop(now + 0.03);
        overtone.stop(now + 0.03);
        fmMod.stop(now + 0.03);
      } catch {
        // Ignore
      }
    };
    this.activeStopCallbacks.add(stopNow);
    carrier.onended = () => this.activeStopCallbacks.delete(stopNow);
  }

  // --- Helpers ---

  private stopSchedulerAndVoices(): void {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    const cbs = Array.from(this.activeStopCallbacks);
    this.activeStopCallbacks.clear();
    for (const cb of cbs) cb();
  }

  private findFirstNoteIndexAt(sec: number): number {
    if (!this.sequence) return 0;
    const notes = this.sequence.notes;
    for (let i = 0; i < notes.length; i++) {
      if (notes[i].startSec >= sec - 0.01) return i;
    }
    return notes.length;
  }

  private recomputeSequenceExtents(): void {
    if (!this.sequence || this.sequence.notes.length === 0) {
      this.durationSec = 0;
      this.totalMeasures = 1;
      return;
    }
    let maxEnd = 0;
    let maxMeasure = 0;
    for (const n of this.sequence.notes) {
      const end = n.startSec + n.durationSec;
      if (end > maxEnd) maxEnd = end;
      if (n.measureIndex > maxMeasure) maxMeasure = n.measureIndex;
    }
    this.durationSec = maxEnd + 0.2;
    this.totalMeasures = maxMeasure + 1;
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): MidiPlayerSnapshot => this.snapshot;

  private buildSnapshot(): MidiPlayerSnapshot {
    return {
      sequence: this.sequence,
      durationSec: this.durationSec,
      totalMeasures: this.totalMeasures,
      isPlaying: this.isPlaying,
      timbre: this.timbre,
      speed: this.speed,
      semitones: this.semitones,
      fineCents: this.fineCents,
      volume: this.volume,
      dynamicJustIntonation: this.dynamicJustIntonation,
      scoreKey: this.scoreKey,
      errorMessage: this.errorMessage,
    };
  }

  private emit(): void {
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export const midiPlayerEngine = new MidiPlayerEngine();
