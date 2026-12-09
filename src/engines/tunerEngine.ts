import {
  INSTRUMENT_PRESETS,
  PitchSmoother,
  buildPitchFrame,
  detectPitchYin,
  type RawPitchDetection,
} from '../core/pitch-detection';
import type {
  InstrumentPresetId,
  PitchFrame,
  TuningConfig,
} from '../core/types';
import { audioSessionManager } from './audioSessionManager';

export type TunerErrorCode =
  | null
  | 'permission-denied'
  | 'no-microphone'
  | 'unsupported'
  | 'unknown';

export interface TunerEngineStatus {
  isRunning: boolean;
  presetId: InstrumentPresetId;
  errorCode: TunerErrorCode;
}

type Listener = () => void;

const MAX_HISTORY_FRAMES = 260;

const EMPTY_FRAME: PitchFrame = {
  timestamp: 0,
  frequencyHz: 0,
  midiFloat: 0,
  smoothedMidiFloat: 0,
  nearestMidi: 69,
  targetHz: 440,
  centsOffset: 0,
  lowerBoundCents: -50,
  upperBoundCents: 50,
  clarity: 0,
  rmsDb: -100,
  isValid: false,
};

/**
 * Tuner 2 Engine: Captures raw microphone input (with EC/NS/AGC disabled),
 * runs YIN pitch detection inside an AudioWorklet (with AnalyserNode fallback),
 * and exposes zero-React-render high-frequency buffers for 60fps Canvas rendering.
 */
class TunerEngine {
  private isRunning = false;
  private presetId: InstrumentPresetId = 'chromatic';
  private errorCode: TunerErrorCode = null;
  private tuningConfig: TuningConfig = {
    temperament: '12-tet',
    a4Hz: 440,
    tonicPitchClass: 0,
  };

  private smoother = new PitchSmoother();
  private latestFrame: PitchFrame = EMPTY_FRAME;
  private history: PitchFrame[] = [];

  private stream: MediaStream | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private silentGain: GainNode | null = null;
  private analyserFallback: AnalyserNode | null = null;
  private fallbackTimerId: number | null = null;
  private fallbackBuffer: Float32Array<ArrayBuffer> | null = null;
  private loadedWorkletContexts = new WeakSet<AudioContext>();

  private listeners = new Set<Listener>();
  private statusSnapshot: TunerEngineStatus = {
    isRunning: false,
    presetId: 'chromatic',
    errorCode: null,
  };

  async start(): Promise<void> {
    if (this.isRunning) return;
    this.errorCode = null;

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      this.errorCode = 'unsupported';
      this.emitStatus();
      return;
    }

    try {
      // Mark tuner active BEFORE opening mic so iOS Safari sets audioSession to 'play-and-record'
      audioSessionManager.setSourceActive('tuner', true, () => this.stop());
      const ctx = await audioSessionManager.unlock();

      // Strictly disable voice-processing filters per SPEC v1.1.0 §5E
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
        video: false,
      });

      this.stream = stream;
      this.smoother.reset();
      this.history = [];
      this.latestFrame = { ...EMPTY_FRAME, targetHz: this.tuningConfig.a4Hz };

      const sourceNode = ctx.createMediaStreamSource(stream);
      this.sourceNode = sourceNode;

      const silentGain = ctx.createGain();
      silentGain.gain.setValueAtTime(0, ctx.currentTime);
      silentGain.connect(ctx.destination);
      this.silentGain = silentGain;

      const workletAttached = await this.tryAttachWorklet(ctx, sourceNode, silentGain);
      if (!workletAttached) {
        this.attachAnalyserFallback(ctx, sourceNode);
      }

      this.isRunning = true;
      this.emitStatus();
    } catch (err) {
      this.cleanupResources();
      audioSessionManager.setSourceActive('tuner', false);

      const errorName = err instanceof Error ? err.name : '';
      if (errorName === 'NotAllowedError' || errorName === 'PermissionDeniedError') {
        this.errorCode = 'permission-denied';
      } else if (errorName === 'NotFoundError' || errorName === 'DevicesNotFoundError') {
        this.errorCode = 'no-microphone';
      } else {
        this.errorCode = 'unknown';
      }
      this.emitStatus();
    }
  }

  stop(): void {
    if (!this.isRunning && !this.stream) return;
    this.isRunning = false;
    this.cleanupResources();
    this.smoother.reset();
    this.latestFrame = { ...EMPTY_FRAME, targetHz: this.tuningConfig.a4Hz };
    audioSessionManager.setSourceActive('tuner', false);
    this.emitStatus();
  }

  async toggle(): Promise<void> {
    if (this.isRunning) {
      this.stop();
    } else {
      await this.start();
    }
  }

  setPreset(presetId: InstrumentPresetId): void {
    if (this.presetId === presetId) return;
    this.presetId = presetId;
    this.smoother.reset();
    this.postWorkletConfig();
    this.emitStatus();
  }

  setTuningConfig(config: TuningConfig): void {
    this.tuningConfig = { ...config };
  }

  clearHistory(): void {
    this.history = [];
  }

  /** Direct high-frequency read for 60fps rAF Canvas & DOM refs (never triggers React state). */
  getLatestFrame(): PitchFrame {
    return this.latestFrame;
  }

  /** Direct high-frequency history read for Soundcorset scrolling Canvas. */
  getHistory(): readonly PitchFrame[] {
    return this.history;
  }

  private async tryAttachWorklet(
    ctx: AudioContext,
    sourceNode: MediaStreamAudioSourceNode,
    silentGain: GainNode,
  ): Promise<boolean> {
    if (!ctx.audioWorklet) return false;
    try {
      if (!this.loadedWorkletContexts.has(ctx)) {
        const baseUrl = import.meta.env.BASE_URL || './';
        const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
        await ctx.audioWorklet.addModule(`${normalizedBase}worklets/pitchProcessor.js`);
        this.loadedWorkletContexts.add(ctx);
      }

      const workletNode = new AudioWorkletNode(ctx, 'pitch-worklet-processor', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
      });

      workletNode.port.onmessage = (event: MessageEvent<RawPitchDetection>) => {
        if (!this.isRunning) return;
        this.handleRawDetection(event.data);
      };

      sourceNode.connect(workletNode);
      workletNode.connect(silentGain);
      this.workletNode = workletNode;
      this.postWorkletConfig();
      return true;
    } catch {
      return false;
    }
  }

  private attachAnalyserFallback(
    ctx: AudioContext,
    sourceNode: MediaStreamAudioSourceNode,
  ): void {
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 4096;
    sourceNode.connect(analyser);
    this.analyserFallback = analyser;
    this.fallbackBuffer = new Float32Array(new ArrayBuffer(analyser.fftSize * 4));

    this.fallbackTimerId = window.setInterval(() => {
      if (!this.isRunning || !this.analyserFallback || !this.fallbackBuffer) return;
      this.analyserFallback.getFloatTimeDomainData(this.fallbackBuffer);
      const preset = INSTRUMENT_PRESETS[this.presetId];
      const raw = detectPitchYin(
        this.fallbackBuffer,
        ctx.sampleRate,
        preset.minHz,
        preset.maxHz,
      );
      this.handleRawDetection(raw);
    }, 22);
  }

  private postWorkletConfig(): void {
    if (!this.workletNode) return;
    const preset = INSTRUMENT_PRESETS[this.presetId];
    this.workletNode.port.postMessage({
      type: 'config',
      minHz: preset.minHz,
      maxHz: preset.maxHz,
      yinThreshold: 0.15,
    });
  }

  private handleRawDetection(raw: RawPitchDetection): void {
    const nowMs = performance.now();
    const frame = buildPitchFrame(
      raw,
      nowMs,
      this.presetId,
      this.tuningConfig,
      this.smoother,
    );
    this.latestFrame = frame;

    this.history.push(frame);
    if (this.history.length > MAX_HISTORY_FRAMES) {
      this.history.shift();
    }
  }

  private cleanupResources(): void {
    if (this.fallbackTimerId !== null) {
      window.clearInterval(this.fallbackTimerId);
      this.fallbackTimerId = null;
    }
    try {
      this.workletNode?.port.close();
      this.workletNode?.disconnect();
    } catch {
      // Ignore
    }
    try {
      this.analyserFallback?.disconnect();
      this.sourceNode?.disconnect();
      this.silentGain?.disconnect();
    } catch {
      // Ignore
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
    }
    this.workletNode = null;
    this.analyserFallback = null;
    this.fallbackBuffer = null;
    this.sourceNode = null;
    this.silentGain = null;
    this.stream = null;
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): TunerEngineStatus => {
    return this.statusSnapshot;
  };

  private emitStatus(): void {
    this.statusSnapshot = {
      isRunning: this.isRunning,
      presetId: this.presetId,
      errorCode: this.errorCode,
    };
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export const tunerEngine = new TunerEngine();
