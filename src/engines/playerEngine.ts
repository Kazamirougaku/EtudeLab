import type { SignalsmithStretchNode } from 'signalsmith-stretch';
import { createStretchNode } from './createStretchNode';
import {
  EQ_BAND_FREQUENCIES,
  PLAYER_SPEED_MAX,
  PLAYER_SPEED_MIN,
  computeChannelMixMatrix,
  computeWaveformPeaks,
  dbToLinearGain,
  decodeWavChunkToFloat32,
  parseWavHeader,
  shouldUseStreamingWav,
  shouldWarnLongFlac,
  type WavHeaderInfo,
} from '../core/audio-utils';
import { calculateTransposeCents } from '../core/tuning';
import type { TuningConfig, VocalProcessMode } from '../core/types';
import type { ExportFormat, Mp3Bitrate } from './audioExportEngine';
import {
  deleteTrackFromLibrary,
  listLibraryTracks,
  loadTrackFromLibrary,
  saveTrackToLibrary,
  updateTrackSettingsInLibrary,
  type SavedTrackSettings,
  type StoredTrackSummary,
} from './audioLibraryDb';
import { audioSessionManager } from './audioSessionManager';

export interface PlayerStateSnapshot {
  trackId: string | null;
  trackName: string | null;
  durationSec: number;
  sampleRate: number;
  isLoading: boolean;
  isPlaying: boolean;
  isStreamingWav: boolean;
  longFlacWarning: boolean;
  errorMessage: string | null;

  // DSP parameters
  speed: number;
  semitones: number;
  fineCents: number;
  applyTemperamentShift: boolean;
  effectiveTotalCents: number;
  preAmpDb: number;
  eqGains: readonly number[];
  leftWeight: number;
  rightWeight: number;
  monoToBothEars: boolean;
  vocalMode: VocalProcessMode;

  // A-B Loop
  loopA: number;
  loopB: number;
  loopEnabled: boolean;
  scoreKey: number;

  // Offline Library & Export
  library: readonly StoredTrackSummary[];
  exportProgress: { active: boolean; percent: number; stage: 'rendering' | 'encoding' };
}

type Listener = () => void;

const WAVEFORM_BINS = 4000;
const STREAM_CHUNK_SEC = 8; // Feed 8s chunks into SignalsmithStretch in streaming WAV mode
const STREAM_LOOKAHEAD_SEC = 16;

interface LiveGraphNodes {
  stretch: SignalsmithStretchNode;
  preAmp: GainNode;
  eqFilters: BiquadFilterNode[];
  splitter: ChannelSplitterNode;
  merger: ChannelMergerNode;
  // Normal L/R matrix gains
  llGain: GainNode;
  rlGain: GainNode;
  lrGain: GainNode;
  rrGain: GainNode;
  // Vocal remove (L - R) branch
  removeL: GainNode;
  removeR: GainNode;
  removeBus: GainNode;
  // Vocal enhance ((L+R)/2 + BPF) branch
  enhanceBus: GainNode;
  enhanceOut: GainNode;
  masterGain: GainNode;
}

class PlayerEngine {
  private trackId: string | null = null;
  private trackName: string | null = null;
  private durationSec = 0;
  private sampleRate = 44100;
  private isLoading = false;
  private isPlaying = false;
  private isStreamingWav = false;
  private longFlacWarning = false;
  private errorMessage: string | null = null;

  // Source storage (either in-memory decoded PCM OR streaming File + WAV header)
  private decodedChannels: Float32Array[] | null = null;
  private streamingFile: Blob | null = null;
  private streamingHeader: WavHeaderInfo | null = null;
  private streamFeedFrameCursor = 0;
  private streamOriginSec = 0;
  private streamBufferedEndSec = 0;
  private streamTimerId: number | null = null;
  private streamFeedInFlight = false;

  // High-frequency Canvas data (read directly at 60fps — never triggers React re-renders)
  private waveformPeaks: Float32Array = new Float32Array(0);
  private lastKnownPositionSec = 0;
  private lastSyncPerfMs = 0;

  // DSP controls
  private speed = 1.0;
  private semitones = 0;
  private fineCents = 0;
  private applyTemperamentShift = false; // Default OFF per SPEC v1.1.0 §5C.2
  private preAmpDb = 0;
  private eqGains: number[] = [0, 0, 0, 0, 0, 0, 0];
  private leftWeight = 1.0;
  private rightWeight = 1.0;
  private monoToBothEars = false;
  private vocalMode: VocalProcessMode = 'normal';

  // A-B Loop & Scenario A scoreKey
  private loopA = 0;
  private loopB = 0;
  private loopEnabled = false;
  private scoreKey = 0;

  // Tuning config synced from global store
  private tuningConfig: TuningConfig = {
    temperament: '12-tet',
    a4Hz: 440,
    tonicPitchClass: 0,
  };

  private graph: LiveGraphNodes | null = null;
  private library: StoredTrackSummary[] = [];
  private exportProgress: { active: boolean; percent: number; stage: 'rendering' | 'encoding' } = {
    active: false,
    percent: 0,
    stage: 'rendering',
  };
  private saveTimerId: number | null = null;
  private listeners = new Set<Listener>();
  private snapshot: PlayerStateSnapshot;

  constructor() {
    this.snapshot = this.buildSnapshot();
    void this.refreshLibrary();
  }

  async refreshLibrary(): Promise<void> {
    this.library = await listLibraryTracks();
    this.emit();
  }

  private computeTotalCents(): number {
    return calculateTransposeCents(
      this.semitones,
      this.fineCents,
      this.tuningConfig,
      this.applyTemperamentShift,
    );
  }

  setTuningConfig(config: TuningConfig): void {
    this.tuningConfig = { ...config };
    if (this.applyTemperamentShift) {
      this.applyStretchSchedule();
    }
    this.emit();
  }

  /**
   * Imports a user-selected audio File (MP3, WAV, M4A, AAC, FLAC, OGG).
   * Automatically engages chunked WAV streaming when decoded PCM > 100MB or > 15min.
   */
  async loadFile(file: File, existingId?: string, savedSettings?: SavedTrackSettings): Promise<void> {
    this.stop();
    this.isLoading = true;
    this.errorMessage = null;
    this.longFlacWarning = shouldWarnLongFlac(file.name, file.size);
    this.emit();

    try {
      // Do NOT await ctx.resume() inside file input onChange (non-trusted gesture on iOS Safari)
      const ctx = audioSessionManager.getContext();
      await this.ensureGraph(ctx);

      this.decodedChannels = null;
      this.streamingFile = null;
      this.streamingHeader = null;
      this.isStreamingWav = false;

      const isWav =
        file.name.toLowerCase().endsWith('.wav') ||
        file.type === 'audio/wav' ||
        file.type === 'audio/x-wav';

      let header: WavHeaderInfo | null = null;
      if (isWav) {
        const headerSlice = await file.slice(0, Math.min(file.size, 262144)).arrayBuffer();
        header = parseWavHeader(headerSlice);
      }

      if (header && shouldUseStreamingWav(header)) {
        // Long WAV anti-OOM streaming mode
        this.isStreamingWav = true;
        this.streamingFile = file;
        this.streamingHeader = header;
        this.sampleRate = header.sampleRate;
        this.durationSec = header.durationSec;
        this.waveformPeaks = await this.scanStreamingWavWaveform(file, header, WAVEFORM_BINS);
      } else {
        // Standard decodeAudioData path
        const arrayBuf = await file.arrayBuffer();
        const audioBuffer = await ctx.decodeAudioData(arrayBuf);
        this.sampleRate = audioBuffer.sampleRate;
        this.durationSec = audioBuffer.duration;
        const left = new Float32Array(audioBuffer.getChannelData(0));
        const right =
          audioBuffer.numberOfChannels > 1
            ? new Float32Array(audioBuffer.getChannelData(1))
            : new Float32Array(left);
        this.decodedChannels = [left, right];
        this.waveformPeaks = computeWaveformPeaks(this.decodedChannels, WAVEFORM_BINS);
      }

      this.trackId = existingId ?? `track-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      this.trackName = file.name;
      this.lastKnownPositionSec = 0;

      if (savedSettings) {
        this.applySavedSettings(savedSettings);
      } else {
        this.resetTrackSettings();
      }

      // Feed initial buffer copies into SignalsmithStretch (preserve decodedChannels from transfer)
      if (this.graph) {
        await this.graph.stretch.dropBuffers();
        if (this.isStreamingWav) {
          await this.prepareStreamingWindow(0);
        } else if (this.decodedChannels) {
          await this.graph.stretch.addBuffers(
            this.decodedChannels.map((ch) => new Float32Array(ch)),
          );
        }
        this.applyAllGraphParams();
      }

      // Persist file + settings offline in IndexedDB
      if (!existingId) {
        await saveTrackToLibrary({
          id: this.trackId,
          name: file.name,
          sizeBytes: file.size,
          mimeType: file.type || 'audio/mpeg',
          durationSec: this.durationSec,
          updatedAt: Date.now(),
          fileBlob: file,
          settings: this.exportCurrentSettings(),
        });
        await this.refreshLibrary();
      }

      this.isLoading = false;
      this.emit();
    } catch (err) {
      this.isLoading = false;
      this.errorMessage = err instanceof Error ? err.message : 'Failed to decode audio file';
      this.emit();
    }
  }

  async loadFromLibrary(id: string): Promise<void> {
    const rec = await loadTrackFromLibrary(id);
    if (!rec) return;
    const file = new File([rec.fileBlob], rec.name, { type: rec.mimeType });
    await this.loadFile(file, rec.id, rec.settings);
  }

  async removeFromLibrary(id: string): Promise<void> {
    await deleteTrackFromLibrary(id);
    await this.refreshLibrary();
  }

  async play(): Promise<void> {
    if (!this.trackId || this.durationSec <= 0) return;
    // Register active source BEFORE unlock so iOS Safari sets audioSession.type = 'playback' first
    audioSessionManager.setSourceActive('player', true, () => this.pause());
    const ctx = await audioSessionManager.unlock();
    await this.ensureGraph(ctx);
    if (!this.graph) return;

    // SPEC v1.1.1 §1: When A-B Loop is enabled and playhead is outside [loopA, loopB), jump to loopA
    if (this.loopEnabled && this.loopB > this.loopA) {
      if (
        this.lastKnownPositionSec < this.loopA - 0.01 ||
        this.lastKnownPositionSec >= this.loopB - 0.02
      ) {
        this.lastKnownPositionSec = this.loopA;
      }
    } else if (this.lastKnownPositionSec >= this.durationSec - 0.05) {
      this.lastKnownPositionSec = 0;
    }

    if (this.isStreamingWav) {
      await this.prepareStreamingWindow(this.lastKnownPositionSec);
      this.startStreamingFeeder();
    }

    this.isPlaying = true;
    this.lastSyncPerfMs = performance.now();
    this.applyStretchSchedule(true);
    this.emit();
  }

  pause(): void {
    if (!this.isPlaying) return;
    this.lastKnownPositionSec = this.getPlaybackPositionSec();
    this.isPlaying = false;
    this.stopStreamingFeeder();
    if (this.graph) {
      this.graph.stretch.schedule({ active: false });
    }
    audioSessionManager.setSourceActive('player', false);
    this.emit();
  }

  stop(): void {
    this.stopStreamingFeeder();
    this.isPlaying = false;
    this.lastKnownPositionSec = this.loopEnabled ? this.loopA : 0;
    if (this.graph) {
      this.graph.stretch.schedule({ active: false });
    }
    audioSessionManager.setSourceActive('player', false);
    this.emit();
  }

  async togglePlay(): Promise<void> {
    if (this.isPlaying) {
      this.pause();
    } else {
      await this.play();
    }
  }

  async seek(targetSec: number): Promise<void> {
    if (!this.trackId || this.durationSec <= 0) return;
    const clamped = Math.max(0, Math.min(this.durationSec, targetSec));
    this.lastKnownPositionSec = clamped;
    this.lastSyncPerfMs = performance.now();

    if (this.isStreamingWav && this.graph) {
      await this.prepareStreamingWindow(clamped);
    }

    if (this.isPlaying) {
      this.applyStretchSchedule(true);
    }
  }

  // --- DSP Setters ---

  setSpeed(speed: number): void {
    const clamped = Math.max(PLAYER_SPEED_MIN, Math.min(PLAYER_SPEED_MAX, Math.round(speed * 100) / 100));
    if (this.speed === clamped) return;
    this.lastKnownPositionSec = this.getPlaybackPositionSec();
    this.lastSyncPerfMs = performance.now();
    this.speed = clamped;
    this.applyStretchSchedule();
    this.scheduleSettingsSave();
    this.emit();
  }

  setSemitones(semitones: number): void {
    const clamped = Math.max(-12, Math.min(12, Math.trunc(semitones)));
    if (this.semitones === clamped) return;
    this.semitones = clamped;
    this.applyStretchSchedule();
    this.scheduleSettingsSave();
    this.emit();
  }

  setFineCents(fineCents: number): void {
    const clamped = Math.max(-50, Math.min(50, Math.round(fineCents)));
    if (this.fineCents === clamped) return;
    this.fineCents = clamped;
    this.applyStretchSchedule();
    this.scheduleSettingsSave();
    this.emit();
  }

  setApplyTemperamentShift(enabled: boolean): void {
    if (this.applyTemperamentShift === enabled) return;
    this.applyTemperamentShift = enabled;
    this.applyStretchSchedule();
    this.scheduleSettingsSave();
    this.emit();
  }

  setPreAmpDb(db: number): void {
    const clamped = Math.max(-12, Math.min(12, Math.round(db * 2) / 2));
    this.preAmpDb = clamped;
    this.applyEqAndPreAmp();
    this.scheduleSettingsSave();
    this.emit();
  }

  setEqBand(index: number, db: number): void {
    if (index < 0 || index >= EQ_BAND_FREQUENCIES.length) return;
    const clamped = Math.max(-12, Math.min(12, Math.round(db * 2) / 2));
    this.eqGains = this.eqGains.map((v, i) => (i === index ? clamped : v));
    this.applyEqAndPreAmp();
    this.scheduleSettingsSave();
    this.emit();
  }

  resetEqFlat(): void {
    this.preAmpDb = 0;
    this.eqGains = [0, 0, 0, 0, 0, 0, 0];
    this.applyEqAndPreAmp();
    this.scheduleSettingsSave();
    this.emit();
  }

  setChannelMix(leftWeight: number, rightWeight: number, monoToBothEars: boolean): void {
    this.leftWeight = Math.max(0, Math.min(1, leftWeight));
    this.rightWeight = Math.max(0, Math.min(1, rightWeight));
    this.monoToBothEars = monoToBothEars;
    this.applyChannelAndVocalNodes();
    this.scheduleSettingsSave();
    this.emit();
  }

  setVocalMode(mode: VocalProcessMode): void {
    if (this.vocalMode === mode) return;
    this.vocalMode = mode;
    this.applyChannelAndVocalNodes();
    this.scheduleSettingsSave();
    this.emit();
  }

  setLoopRange(loopA: number, loopB: number): void {
    const a = Math.max(0, Math.min(this.durationSec, loopA));
    const b = Math.max(0, Math.min(this.durationSec, loopB));
    this.loopA = Math.min(a, b);
    this.loopB = Math.max(a, b);
    if (this.loopB - this.loopA < 0.05 && this.durationSec > 0.1) {
      this.loopB = Math.min(this.durationSec, this.loopA + 0.05);
    }
    this.applyStretchSchedule();
    this.scheduleSettingsSave();
    this.emit();
  }

  setLoopEnabled(enabled: boolean): void {
    this.loopEnabled = enabled;
    if (enabled && this.loopB <= this.loopA && this.durationSec > 0) {
      this.loopA = 0;
      this.loopB = this.durationSec;
    }

    // SPEC v1.1.1 §1: If enabling A-B loop while playhead is outside [loopA, loopB), jump immediately to loopA
    let jumpedToA = false;
    if (enabled && this.loopB > this.loopA) {
      const currentPos = this.getPlaybackPositionSec();
      if (currentPos < this.loopA - 0.01 || currentPos >= this.loopB - 0.02) {
        this.lastKnownPositionSec = this.loopA;
        this.lastSyncPerfMs = performance.now();
        jumpedToA = true;
        if (this.isStreamingWav && this.graph) {
          void this.prepareStreamingWindow(this.loopA).then(() => {
            if (this.isPlaying) this.applyStretchSchedule(true);
          });
        }
      }
    }

    this.applyStretchSchedule(jumpedToA);
    this.scheduleSettingsSave();
    this.emit();
  }

  setScoreKey(key: number): void {
    this.scoreKey = ((Math.trunc(key) % 12) + 12) % 12;
    this.scheduleSettingsSave();
    this.emit();
  }

  // --- High-frequency getters for 60fps Waveform Canvas ---

  getWaveformPeaks(): Float32Array {
    return this.waveformPeaks;
  }

  getPlaybackPositionSec(): number {
    if (!this.isPlaying) return this.lastKnownPositionSec;
    const elapsedRealSec = (performance.now() - this.lastSyncPerfMs) / 1000;
    let pos = this.lastKnownPositionSec + elapsedRealSec * this.speed;

    if (this.loopEnabled && this.loopB > this.loopA) {
      const span = this.loopB - this.loopA;
      if (pos >= this.loopB) {
        pos = this.loopA + ((pos - this.loopA) % span);
      }
    } else if (pos >= this.durationSec) {
      pos = this.durationSec;
    }
    return Math.max(0, pos);
  }

  // --- Offline Export (MP3 / FLAC) ---

  async exportAudio(options: {
    format: ExportFormat;
    mp3Bitrate: Mp3Bitrate;
    range: 'ab' | 'full';
  }): Promise<void> {
    if (!this.trackId || this.durationSec <= 0 || this.exportProgress.active) return;

    this.exportProgress = { active: true, percent: 0, stage: 'rendering' };
    this.emit();

    try {
      const startSec = options.range === 'ab' ? this.loopA : 0;
      const endSec =
        options.range === 'ab' && this.loopB > this.loopA ? this.loopB : this.durationSec;

      const sourceChannels = await this.extractChannelsForRange(startSec, endSec);
      const { exportProcessedAudio, triggerBlobDownload } = await import('./audioExportEngine');
      const blob = await exportProcessedAudio({
        channels: sourceChannels,
        sampleRate: this.sampleRate,
        speed: this.speed,
        totalPitchSemitones: this.computeTotalCents() / 100,
        preAmpDb: this.preAmpDb,
        eqGains: this.eqGains,
        leftWeight: this.leftWeight,
        rightWeight: this.rightWeight,
        monoToBothEars: this.monoToBothEars,
        vocalMode: this.vocalMode,
        format: options.format,
        mp3Bitrate: options.mp3Bitrate,
        onProgress: (percent, stage) => {
          this.exportProgress = { active: true, percent, stage };
          this.emit();
        },
      });

      const baseName = (this.trackName ?? 'audio').replace(/\.[^.]+$/, '');
      const speedTag = `${Math.round(this.speed * 100)}pct`;
      const pitchTag =
        this.semitones !== 0 ? `_${this.semitones > 0 ? '+' : ''}${this.semitones}st` : '';
      const rangeTag = options.range === 'ab' ? '_AB' : '';
      const ext = options.format === 'mp3' ? 'mp3' : 'flac';
      triggerBlobDownload(blob, `${baseName}_${speedTag}${pitchTag}${rangeTag}.${ext}`);
    } finally {
      this.exportProgress = { active: false, percent: 0, stage: 'rendering' };
      this.emit();
    }
  }

  private async extractChannelsForRange(startSec: number, endSec: number): Promise<Float32Array[]> {
    const sr = this.sampleRate;
    const startFrame = Math.max(0, Math.floor(startSec * sr));
    const endFrame = Math.min(Math.floor(this.durationSec * sr), Math.ceil(endSec * sr));

    if (this.decodedChannels) {
      return this.decodedChannels.map((ch) => ch.slice(startFrame, endFrame));
    }

    if (this.isStreamingWav && this.streamingFile && this.streamingHeader) {
      const h = this.streamingHeader;
      const byteStart = h.dataOffset + startFrame * h.blockAlign;
      const byteEnd = Math.min(
        h.dataOffset + h.dataByteLength,
        h.dataOffset + endFrame * h.blockAlign,
      );
      const raw = await this.streamingFile.slice(byteStart, byteEnd).arrayBuffer();
      const decoded = decodeWavChunkToFloat32(raw, h);
      return decoded.length > 1 ? [decoded[0], decoded[1]] : [decoded[0], decoded[0]];
    }

    throw new Error('No audio source loaded');
  }

  // --- Long WAV Streaming Helpers ---

  private async scanStreamingWavWaveform(
    file: Blob,
    header: WavHeaderInfo,
    bins: number,
  ): Promise<Float32Array> {
    const peaks = new Float32Array(bins * 2);
    const totalFrames = header.totalFrames;
    const framesPerBin = totalFrames / bins;
    const batchBins = 128;

    // Sample a short slice per bin (up to 64 frames) so even a 2GB WAV renders peaks in <300ms
    const sampleFramesPerBin = Math.max(1, Math.min(64, Math.floor(framesPerBin)));

    for (let b = 0; b < bins; b += batchBins) {
      const endBin = Math.min(bins, b + batchBins);
      const promises: Promise<void>[] = [];

      for (let idx = b; idx < endBin; idx++) {
        const frameStart = Math.floor(idx * framesPerBin);
        const byteStart = header.dataOffset + frameStart * header.blockAlign;
        const byteLen = sampleFramesPerBin * header.blockAlign;
        promises.push(
          file
            .slice(byteStart, byteStart + byteLen)
            .arrayBuffer()
            .then((raw) => {
              const chs = decodeWavChunkToFloat32(raw, header);
              let minV = 1;
              let maxV = -1;
              const len = chs[0]?.length ?? 0;
              for (let i = 0; i < len; i++) {
                let m = 0;
                for (let c = 0; c < chs.length; c++) m += chs[c][i];
                m /= chs.length;
                if (m < minV) minV = m;
                if (m > maxV) maxV = m;
              }
              peaks[idx * 2] = len > 0 ? minV : 0;
              peaks[idx * 2 + 1] = len > 0 ? maxV : 0;
            }),
        );
      }

      await Promise.all(promises);
    }

    return peaks;
  }

  private async prepareStreamingWindow(startSec: number): Promise<void> {
    if (!this.graph || !this.streamingFile || !this.streamingHeader) return;
    await this.graph.stretch.dropBuffers();
    this.streamOriginSec = startSec;
    this.streamFeedFrameCursor = Math.floor(startSec * this.streamingHeader.sampleRate);
    this.streamBufferedEndSec = startSec;
    await this.feedNextStreamingChunk();
    await this.feedNextStreamingChunk();
  }

  private async feedNextStreamingChunk(): Promise<void> {
    if (
      this.streamFeedInFlight ||
      !this.graph ||
      !this.streamingFile ||
      !this.streamingHeader
    ) {
      return;
    }

    const h = this.streamingHeader;
    if (this.streamFeedFrameCursor >= h.totalFrames) return;

    this.streamFeedInFlight = true;
    try {
      const chunkFrames = Math.min(
        Math.floor(STREAM_CHUNK_SEC * h.sampleRate),
        h.totalFrames - this.streamFeedFrameCursor,
      );
      if (chunkFrames <= 0) return;

      const byteStart = h.dataOffset + this.streamFeedFrameCursor * h.blockAlign;
      const byteEnd = byteStart + chunkFrames * h.blockAlign;
      const raw = await this.streamingFile.slice(byteStart, byteEnd).arrayBuffer();
      const chs = decodeWavChunkToFloat32(raw, h);
      const stereo = chs.length > 1 ? [chs[0], chs[1]] : [chs[0], chs[0]];
      await this.graph.stretch.addBuffers(stereo);

      this.streamFeedFrameCursor += chunkFrames;
      this.streamBufferedEndSec = this.streamFeedFrameCursor / h.sampleRate;
    } finally {
      this.streamFeedInFlight = false;
    }
  }

  private startStreamingFeeder(): void {
    this.stopStreamingFeeder();
    this.streamTimerId = window.setInterval(() => {
      if (!this.isPlaying || !this.isStreamingWav || !this.graph) return;
      const pos = this.getPlaybackPositionSec();

      // Handle A-B loop wrap in streaming WAV mode
      if (this.loopEnabled && this.loopB > this.loopA && pos >= this.loopB - 0.08) {
        void this.seek(this.loopA);
        return;
      }

      if (pos >= this.durationSec - 0.05) {
        this.pause();
        this.lastKnownPositionSec = this.durationSec;
        return;
      }

      if (this.streamBufferedEndSec - pos < STREAM_LOOKAHEAD_SEC) {
        void this.feedNextStreamingChunk();
      }

      // Drop old Ring Buffer history behind playhead to keep RAM flat
      const localInputSec = pos - this.streamOriginSec;
      if (localInputSec > 6) {
        void this.graph.stretch.dropBuffers(localInputSec - 4);
      }
    }, 500);
  }

  private stopStreamingFeeder(): void {
    if (this.streamTimerId !== null) {
      window.clearInterval(this.streamTimerId);
      this.streamTimerId = null;
    }
  }

  // --- Audio Graph Construction & Updates ---

  private async ensureGraph(ctx: AudioContext): Promise<void> {
    if (this.graph) return;

    // CRITICAL for Safari/WebKit: use numberOfInputs: 1 (unconnected -> inputList[0] = []).
    // Passing numberOfInputs: 0 makes inputList[0] undefined, crashing SignalsmithStretch.js
    // line 268 (`inputs[c % inputs.length]`) on the first inactive frame and permanently killing audio!
    const stretch = await createStretchNode(ctx, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });

    stretch.setUpdateInterval(0.05, () => {
      if (!this.isPlaying) return;
      const absolutePos = this.isStreamingWav
        ? this.streamOriginSec + stretch.inputTime
        : stretch.inputTime;

      this.lastKnownPositionSec = Math.max(0, Math.min(this.durationSec, absolutePos));
      this.lastSyncPerfMs = performance.now();

      if (!this.loopEnabled && this.durationSec > 0 && absolutePos >= this.durationSec - 0.04) {
        this.pause();
        this.lastKnownPositionSec = this.durationSec;
      }
    });

    const preAmp = ctx.createGain();
    stretch.connect(preAmp);

    let current: AudioNode = preAmp;
    const eqFilters: BiquadFilterNode[] = EQ_BAND_FREQUENCIES.map((freq, idx) => {
      const f = ctx.createBiquadFilter();
      f.type =
        idx === 0 ? 'lowshelf' : idx === EQ_BAND_FREQUENCIES.length - 1 ? 'highshelf' : 'peaking';
      f.frequency.setValueAtTime(freq, ctx.currentTime);
      f.Q.setValueAtTime(1.1, ctx.currentTime);
      f.gain.setValueAtTime(0, ctx.currentTime);
      current.connect(f);
      current = f;
      return f;
    });

    const splitter = ctx.createChannelSplitter(2);
    const merger = ctx.createChannelMerger(2);
    current.connect(splitter);

    // Branch 1: Normal arbitrary L/R gain matrix
    const llGain = ctx.createGain();
    const rlGain = ctx.createGain();
    const lrGain = ctx.createGain();
    const rrGain = ctx.createGain();
    splitter.connect(llGain, 0);
    splitter.connect(rlGain, 1);
    splitter.connect(lrGain, 0);
    splitter.connect(rrGain, 1);
    llGain.connect(merger, 0, 0);
    rlGain.connect(merger, 0, 0);
    lrGain.connect(merger, 0, 1);
    rrGain.connect(merger, 0, 1);

    // Branch 2: Phase cancellation vocal removal (L - R)
    const removeL = ctx.createGain();
    const removeR = ctx.createGain();
    const removeBus = ctx.createGain();
    removeL.gain.setValueAtTime(0.707, ctx.currentTime);
    removeR.gain.setValueAtTime(-0.707, ctx.currentTime);
    removeBus.gain.setValueAtTime(0, ctx.currentTime);
    splitter.connect(removeL, 0);
    splitter.connect(removeR, 1);
    removeL.connect(removeBus);
    removeR.connect(removeBus);
    removeBus.connect(merger, 0, 0);
    removeBus.connect(merger, 0, 1);

    // Branch 3: Experimental lightweight vocal enhance ((L+R)/2 + 200Hz~4kHz BPF)
    const enhanceBus = ctx.createGain();
    enhanceBus.gain.setValueAtTime(0.5, ctx.currentTime);
    splitter.connect(enhanceBus, 0);
    splitter.connect(enhanceBus, 1);

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(200, ctx.currentTime);
    hp.Q.setValueAtTime(0.7, ctx.currentTime);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(4000, ctx.currentTime);
    lp.Q.setValueAtTime(0.7, ctx.currentTime);

    const presence = ctx.createBiquadFilter();
    presence.type = 'peaking';
    presence.frequency.setValueAtTime(1800, ctx.currentTime);
    presence.Q.setValueAtTime(0.9, ctx.currentTime);
    presence.gain.setValueAtTime(4.5, ctx.currentTime);

    const enhanceOut = ctx.createGain();
    enhanceOut.gain.setValueAtTime(0, ctx.currentTime);

    enhanceBus.connect(hp);
    hp.connect(lp);
    lp.connect(presence);
    presence.connect(enhanceOut);
    enhanceOut.connect(merger, 0, 0);
    enhanceOut.connect(merger, 0, 1);

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(1, ctx.currentTime);
    merger.connect(masterGain);
    masterGain.connect(ctx.destination);

    this.graph = {
      stretch,
      preAmp,
      eqFilters,
      splitter,
      merger,
      llGain,
      rlGain,
      lrGain,
      rrGain,
      removeL,
      removeR,
      removeBus,
      enhanceBus,
      enhanceOut,
      masterGain,
    };

    this.applyAllGraphParams();
  }

  private applyAllGraphParams(): void {
    this.applyEqAndPreAmp();
    this.applyChannelAndVocalNodes();
    this.applyStretchSchedule();
  }

  private applyEqAndPreAmp(): void {
    if (!this.graph) return;
    const now = audioSessionManager.getContext().currentTime;
    this.graph.preAmp.gain.setTargetAtTime(dbToLinearGain(this.preAmpDb), now, 0.015);
    for (let i = 0; i < this.graph.eqFilters.length; i++) {
      this.graph.eqFilters[i].gain.setTargetAtTime(this.eqGains[i] ?? 0, now, 0.015);
    }
  }

  private applyChannelAndVocalNodes(): void {
    if (!this.graph) return;
    const now = audioSessionManager.getContext().currentTime;
    const g = this.graph;

    if (this.vocalMode === 'normal') {
      const m = computeChannelMixMatrix(this.leftWeight, this.rightWeight, this.monoToBothEars);
      g.llGain.gain.setTargetAtTime(m.ll, now, 0.015);
      g.rlGain.gain.setTargetAtTime(m.rl, now, 0.015);
      g.lrGain.gain.setTargetAtTime(m.lr, now, 0.015);
      g.rrGain.gain.setTargetAtTime(m.rr, now, 0.015);
      g.removeBus.gain.setTargetAtTime(0, now, 0.015);
      g.enhanceOut.gain.setTargetAtTime(0, now, 0.015);
    } else if (this.vocalMode === 'remove') {
      g.llGain.gain.setTargetAtTime(0, now, 0.015);
      g.rlGain.gain.setTargetAtTime(0, now, 0.015);
      g.lrGain.gain.setTargetAtTime(0, now, 0.015);
      g.rrGain.gain.setTargetAtTime(0, now, 0.015);
      g.removeBus.gain.setTargetAtTime(1, now, 0.015);
      g.enhanceOut.gain.setTargetAtTime(0, now, 0.015);
    } else {
      g.llGain.gain.setTargetAtTime(0, now, 0.015);
      g.rlGain.gain.setTargetAtTime(0, now, 0.015);
      g.lrGain.gain.setTargetAtTime(0, now, 0.015);
      g.rrGain.gain.setTargetAtTime(0, now, 0.015);
      g.removeBus.gain.setTargetAtTime(0, now, 0.015);
      g.enhanceOut.gain.setTargetAtTime(1, now, 0.015);
    }
  }

  private applyStretchSchedule(includePosition = false): void {
    if (!this.graph) return;
    const totalSemitones = this.computeTotalCents() / 100;
    const useNativeLoop = !this.isStreamingWav && this.loopEnabled && this.loopB > this.loopA;

    const opts: Parameters<SignalsmithStretchNode['schedule']>[0] = {
      active: this.isPlaying,
      rate: this.speed,
      semitones: totalSemitones,
      loopStart: useNativeLoop ? this.loopA : 0,
      loopEnd: useNativeLoop ? this.loopB : 0,
    };

    if (includePosition) {
      opts.input = this.isStreamingWav
        ? Math.max(0, this.lastKnownPositionSec - this.streamOriginSec)
        : this.lastKnownPositionSec;
    }

    this.graph.stretch.schedule(opts);
  }

  // --- Settings Serialization ---

  private resetTrackSettings(): void {
    this.speed = 1.0;
    this.semitones = 0;
    this.fineCents = 0;
    this.applyTemperamentShift = false;
    this.preAmpDb = 0;
    this.eqGains = [0, 0, 0, 0, 0, 0, 0];
    this.leftWeight = 1.0;
    this.rightWeight = 1.0;
    this.monoToBothEars = false;
    this.vocalMode = 'normal';
    this.loopA = 0;
    this.loopB = this.durationSec;
    this.loopEnabled = false;
    this.scoreKey = 0;
  }

  private applySavedSettings(s: SavedTrackSettings): void {
    this.speed = s.speed ?? 1.0;
    this.semitones = s.semitones ?? 0;
    this.fineCents = s.fineCents ?? 0;
    this.applyTemperamentShift = s.applyTemperamentShift ?? false;
    this.preAmpDb = s.preAmpDb ?? 0;
    this.eqGains = Array.isArray(s.eqGains) && s.eqGains.length === 7 ? [...s.eqGains] : [0, 0, 0, 0, 0, 0, 0];
    this.leftWeight = s.leftWeight ?? 1.0;
    this.rightWeight = s.rightWeight ?? 1.0;
    this.monoToBothEars = s.monoToBothEars ?? false;
    this.vocalMode = s.vocalMode ?? 'normal';
    this.loopA = Math.min(this.durationSec, Math.max(0, s.loopA ?? 0));
    this.loopB = Math.min(this.durationSec, Math.max(this.loopA, s.loopB ?? this.durationSec));
    this.loopEnabled = s.loopEnabled ?? false;
    this.scoreKey = s.scoreKey ?? 0;
  }

  private exportCurrentSettings(): SavedTrackSettings {
    return {
      speed: this.speed,
      semitones: this.semitones,
      fineCents: this.fineCents,
      applyTemperamentShift: this.applyTemperamentShift,
      preAmpDb: this.preAmpDb,
      eqGains: [...this.eqGains],
      leftWeight: this.leftWeight,
      rightWeight: this.rightWeight,
      monoToBothEars: this.monoToBothEars,
      vocalMode: this.vocalMode,
      loopA: this.loopA,
      loopB: this.loopB,
      loopEnabled: this.loopEnabled,
      scoreKey: this.scoreKey,
    };
  }

  private scheduleSettingsSave(): void {
    if (!this.trackId) return;
    if (this.saveTimerId !== null) window.clearTimeout(this.saveTimerId);
    const id = this.trackId;
    this.saveTimerId = window.setTimeout(() => {
      void updateTrackSettingsInLibrary(id, this.exportCurrentSettings());
    }, 400);
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): PlayerStateSnapshot => this.snapshot;

  private buildSnapshot(): PlayerStateSnapshot {
    return {
      trackId: this.trackId,
      trackName: this.trackName,
      durationSec: this.durationSec,
      sampleRate: this.sampleRate,
      isLoading: this.isLoading,
      isPlaying: this.isPlaying,
      isStreamingWav: this.isStreamingWav,
      longFlacWarning: this.longFlacWarning,
      errorMessage: this.errorMessage,
      speed: this.speed,
      semitones: this.semitones,
      fineCents: this.fineCents,
      applyTemperamentShift: this.applyTemperamentShift,
      effectiveTotalCents: this.computeTotalCents(),
      preAmpDb: this.preAmpDb,
      eqGains: [...this.eqGains],
      leftWeight: this.leftWeight,
      rightWeight: this.rightWeight,
      monoToBothEars: this.monoToBothEars,
      vocalMode: this.vocalMode,
      loopA: this.loopA,
      loopB: this.loopB,
      loopEnabled: this.loopEnabled,
      scoreKey: this.scoreKey,
      library: this.library,
      exportProgress: { ...this.exportProgress },
    };
  }

  private emit(): void {
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export const playerEngine = new PlayerEngine();
