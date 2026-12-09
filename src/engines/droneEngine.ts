import { midiToFrequencyHz } from '../core/tuning';
import type { TuningConfig } from '../core/types';
import { audioSessionManager } from './audioSessionManager';

export type DroneTimbre = 'sine' | 'flute';

export interface DroneStateSnapshot {
  isPlaying: boolean;
  midi: number;
  timbre: DroneTimbre;
  volume: number; // 0 ~ 1
  vibratoDepthCents: number; // 0 ~ 15
  frequencyHz: number;
}

type Listener = () => void;

const fluteWaveCache = new WeakMap<BaseAudioContext, PeriodicWave>();

/**
 * Shared additive-synthesis flute PeriodicWave (reused by DroneEngine & Phase 5 MidiPlayerEngine).
 */
export function getFlutePeriodicWave(ctx: BaseAudioContext): PeriodicWave {
  const cached = fluteWaveCache.get(ctx);
  if (cached) return cached;

  // Fundamental + gentle 2nd, 3rd, 4th, 5th harmonics characteristic of concert flute
  const real = new Float32Array([0, 0, 0, 0, 0, 0]);
  const imag = new Float32Array([0, 1.0, 0.36, 0.13, 0.045, 0.015]);
  const wave = ctx.createPeriodicWave(real, imag, { disableNormalization: false });
  fluteWaveCache.set(ctx, wave);
  return wave;
}

/**
 * Creates a reusable 2-second looped white noise AudioBuffer for subtle flute breathiness.
 */
export function createBreathNoiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * 2));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

interface ActiveVoiceNodes {
  osc: OscillatorNode;
  masterGain: GainNode;
  toneFilter?: BiquadFilterNode;
  lfo?: OscillatorNode;
  lfoGain?: GainNode;
  noiseSource?: AudioBufferSourceNode;
  noiseFilter?: BiquadFilterNode;
  noiseGain?: GainNode;
}

class DroneEngine {
  private isPlaying = false;
  private midi = 69; // Default A4
  private timbre: DroneTimbre = 'flute';
  private volume = 0.45;
  private vibratoDepthCents = 4.5;
  private tuningConfig: TuningConfig = {
    temperament: '12-tet',
    a4Hz: 440,
    tonicPitchClass: 0,
  };

  private activeVoice: ActiveVoiceNodes | null = null;
  private breathBuffer: AudioBuffer | null = null;
  private listeners = new Set<Listener>();
  private snapshot: DroneStateSnapshot = {
    isPlaying: false,
    midi: 69,
    timbre: 'flute',
    volume: 0.45,
    vibratoDepthCents: 4.5,
    frequencyHz: 440,
  };

  private computeCurrentFrequency(): number {
    return midiToFrequencyHz(this.midi, this.tuningConfig);
  }

  async start(midi?: number): Promise<void> {
    if (midi !== undefined) {
      this.midi = Math.max(21, Math.min(108, Math.round(midi)));
    }
    const ctx = await audioSessionManager.unlock();

    if (this.isPlaying && this.activeVoice) {
      this.applyLiveFrequency(ctx);
      this.emit();
      return;
    }

    this.teardownVoice(ctx, true);
    this.buildAndStartVoice(ctx);
    this.isPlaying = true;
    audioSessionManager.setSourceActive('drone', true, () => this.stop());
    this.emit();
  }

  stop(): void {
    if (!this.isPlaying && !this.activeVoice) return;
    this.isPlaying = false;

    try {
      const ctx = audioSessionManager.getContext();
      this.teardownVoice(ctx, false);
    } catch {
      this.activeVoice = null;
    }

    audioSessionManager.setSourceActive('drone', false);
    this.emit();
  }

  async toggle(): Promise<void> {
    if (this.isPlaying) {
      this.stop();
    } else {
      await this.start();
    }
  }

  setMidi(midi: number): void {
    this.midi = Math.max(21, Math.min(108, Math.round(midi)));
    if (this.isPlaying && this.activeVoice) {
      this.applyLiveFrequency(audioSessionManager.getContext());
    }
    this.emit();
  }

  setTuningConfig(config: TuningConfig): void {
    this.tuningConfig = { ...config };
    if (this.isPlaying && this.activeVoice) {
      this.applyLiveFrequency(audioSessionManager.getContext());
    }
    this.emit();
  }

  setTimbre(timbre: DroneTimbre): void {
    if (this.timbre === timbre) return;
    this.timbre = timbre;
    if (this.isPlaying) {
      const ctx = audioSessionManager.getContext();
      this.teardownVoice(ctx, false);
      this.buildAndStartVoice(ctx);
    }
    this.emit();
  }

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    if (this.isPlaying && this.activeVoice) {
      const ctx = audioSessionManager.getContext();
      const now = ctx.currentTime;
      const targetGain = this.computeOutputGain();
      this.activeVoice.masterGain.gain.setTargetAtTime(targetGain, now, 0.025);
    }
    this.emit();
  }

  setVibratoDepthCents(depthCents: number): void {
    this.vibratoDepthCents = Math.max(0, Math.min(15, depthCents));
    if (this.isPlaying && this.activeVoice?.lfoGain) {
      const ctx = audioSessionManager.getContext();
      this.activeVoice.lfoGain.gain.setTargetAtTime(
        this.vibratoDepthCents,
        ctx.currentTime,
        0.03,
      );
    }
    this.emit();
  }

  private computeOutputGain(): number {
    // Gentle logarithmic loudness curve with headroom protection
    return this.volume * this.volume * 0.42;
  }

  private buildAndStartVoice(ctx: AudioContext): void {
    const now = ctx.currentTime;
    const freq = this.computeCurrentFrequency();

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.0001, now);
    masterGain.gain.linearRampToValueAtTime(
      Math.max(0.0001, this.computeOutputGain()),
      now + (this.timbre === 'flute' ? 0.085 : 0.055),
    );
    masterGain.connect(ctx.destination);

    const osc = ctx.createOscillator();
    osc.frequency.setValueAtTime(freq, now);

    const nodes: ActiveVoiceNodes = { osc, masterGain };

    if (this.timbre === 'sine') {
      osc.type = 'sine';
      osc.connect(masterGain);
    } else {
      // Additive-synthesis flute: PeriodicWave + subtle warmth filter + LFO vibrato + bandpass breath noise
      osc.setPeriodicWave(getFlutePeriodicWave(ctx));

      const toneFilter = ctx.createBiquadFilter();
      toneFilter.type = 'lowpass';
      toneFilter.frequency.setValueAtTime(Math.min(5200, Math.max(1200, freq * 4.5)), now);
      toneFilter.Q.setValueAtTime(0.7, now);
      osc.connect(toneFilter);
      toneFilter.connect(masterGain);
      nodes.toneFilter = toneFilter;

      // Subtle vibrato LFO
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(5.1, now);
      const lfoGain = ctx.createGain();
      lfoGain.gain.setValueAtTime(this.vibratoDepthCents, now);
      lfo.connect(lfoGain);
      lfoGain.connect(osc.detune);
      lfo.start(now);
      nodes.lfo = lfo;
      nodes.lfoGain = lfoGain;

      // Subtle breath noise layer
      if (!this.breathBuffer || this.breathBuffer.sampleRate !== ctx.sampleRate) {
        this.breathBuffer = createBreathNoiseBuffer(ctx);
      }
      const noiseSource = ctx.createBufferSource();
      noiseSource.buffer = this.breathBuffer;
      noiseSource.loop = true;

      const noiseFilter = ctx.createBiquadFilter();
      noiseFilter.type = 'bandpass';
      noiseFilter.frequency.setValueAtTime(Math.min(3400, Math.max(700, freq * 2.2)), now);
      noiseFilter.Q.setValueAtTime(2.6, now);

      const noiseGain = ctx.createGain();
      noiseGain.gain.setValueAtTime(0.038, now);

      noiseSource.connect(noiseFilter);
      noiseFilter.connect(noiseGain);
      noiseGain.connect(masterGain);
      noiseSource.start(now);

      nodes.noiseSource = noiseSource;
      nodes.noiseFilter = noiseFilter;
      nodes.noiseGain = noiseGain;
    }

    osc.start(now);
    this.activeVoice = nodes;
  }

  private applyLiveFrequency(ctx: AudioContext): void {
    if (!this.activeVoice) return;
    const now = ctx.currentTime;
    const freq = this.computeCurrentFrequency();
    this.activeVoice.osc.frequency.setTargetAtTime(freq, now, 0.018);

    if (this.activeVoice.toneFilter) {
      this.activeVoice.toneFilter.frequency.setTargetAtTime(
        Math.min(5200, Math.max(1200, freq * 4.5)),
        now,
        0.025,
      );
    }
    if (this.activeVoice.noiseFilter) {
      this.activeVoice.noiseFilter.frequency.setTargetAtTime(
        Math.min(3400, Math.max(700, freq * 2.2)),
        now,
        0.025,
      );
    }
  }

  private teardownVoice(ctx: AudioContext, immediate: boolean): void {
    const voice = this.activeVoice;
    if (!voice) return;
    this.activeVoice = null;

    const now = ctx.currentTime;
    const releaseSec = immediate ? 0.015 : 0.085;

    try {
      voice.masterGain.gain.cancelScheduledValues(now);
      voice.masterGain.gain.setValueAtTime(
        Math.max(0.0001, voice.masterGain.gain.value),
        now,
      );
      voice.masterGain.gain.exponentialRampToValueAtTime(0.0001, now + releaseSec);

      const stopTime = now + releaseSec + 0.02;
      voice.osc.stop(stopTime);
      voice.lfo?.stop(stopTime);
      voice.noiseSource?.stop(stopTime);

      window.setTimeout(() => {
        try {
          voice.osc.disconnect();
          voice.lfo?.disconnect();
          voice.lfoGain?.disconnect();
          voice.toneFilter?.disconnect();
          voice.noiseSource?.disconnect();
          voice.noiseFilter?.disconnect();
          voice.noiseGain?.disconnect();
          voice.masterGain.disconnect();
        } catch {
          // Ignore already disconnected nodes
        }
      }, Math.ceil((releaseSec + 0.06) * 1000));
    } catch {
      // Ignore stop errors if context closed
    }
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): DroneStateSnapshot => {
    return this.snapshot;
  };

  private emit(): void {
    this.snapshot = {
      isPlaying: this.isPlaying,
      midi: this.midi,
      timbre: this.timbre,
      volume: this.volume,
      vibratoDepthCents: this.vibratoDepthCents,
      frequencyHz: this.computeCurrentFrequency(),
    };
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export const droneEngine = new DroneEngine();
