import { createMp3Encoder } from 'wasm-media-encoders';
import { createStretchNode } from './createStretchNode';
import {
  EQ_BAND_FREQUENCIES,
  computeChannelMixMatrix,
  dbToLinearGain,
} from '../core/audio-utils';
import type { VocalProcessMode } from '../core/types';

export type ExportFormat = 'mp3' | 'flac';
export type Mp3Bitrate = 192 | 320;

export interface AudioExportParams {
  channels: Float32Array[]; // Source PCM for the selected range (start..end)
  sampleRate: number;
  speed: number; // 0.5 ~ 3.0
  totalPitchSemitones: number; // includes fine cents & optional temperament shift
  preAmpDb: number;
  eqGains: readonly number[]; // length 7
  leftWeight: number;
  rightWeight: number;
  monoToBothEars: boolean;
  vocalMode: VocalProcessMode;
  format: ExportFormat;
  mp3Bitrate: Mp3Bitrate;
  onProgress?: (percent: number, stage: 'rendering' | 'encoding') => void;
}

interface LibFlacGlobal {
  isReady?: () => boolean;
  on?: (event: 'ready', cb: () => void) => void;
  onready?: (() => void) | null;
  create_libflac_encoder: (
    sampleRate: number,
    channels: number,
    bitsPerSample: number,
    compressionLevel: number,
    totalSamples: number,
    isVerify: boolean,
    blockSize: number,
  ) => number;
  init_encoder_stream: (
    encoder: number,
    writeCb: (data: Uint8Array, bytes: number, samples: number, frame: number) => void,
  ) => number;
  FLAC__stream_encoder_process_interleaved: (
    encoder: number,
    buffer: Int32Array,
    samples: number,
  ) => boolean;
  FLAC__stream_encoder_finish: (encoder: number) => boolean;
  FLAC__stream_encoder_delete: (encoder: number) => void;
}

interface WindowWithFlac extends Window {
  FLAC_SCRIPT_LOCATION?: string;
  Flac?: LibFlacGlobal;
}

let flacLoadPromise: Promise<LibFlacGlobal> | null = null;

function loadLibFlac(): Promise<LibFlacGlobal> {
  if (flacLoadPromise) return flacLoadPromise;

  flacLoadPromise = new Promise<LibFlacGlobal>((resolve, reject) => {
    const win = window as WindowWithFlac;
    const baseUrl = import.meta.env.BASE_URL || './';
    const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    const wasmDir = `${normalizedBase}wasm/`;
    win.FLAC_SCRIPT_LOCATION = wasmDir;

    const finishWhenReady = (flac: LibFlacGlobal) => {
      if (typeof flac.isReady === 'function' && flac.isReady()) {
        resolve(flac);
      } else if (typeof flac.on === 'function') {
        flac.on('ready', () => resolve(flac));
      } else {
        flac.onready = () => resolve(flac);
      }
    };

    if (win.Flac) {
      finishWhenReady(win.Flac);
      return;
    }

    const script = document.createElement('script');
    script.src = `${wasmDir}libflac.min.wasm.js`;
    script.async = true;
    script.onload = () => {
      if (win.Flac) {
        finishWhenReady(win.Flac);
      } else {
        flacLoadPromise = null;
        reject(new Error('libflac.js loaded without exposing global Flac'));
      }
    };
    script.onerror = () => {
      flacLoadPromise = null;
      reject(new Error('Failed to load libflac WASM encoder script'));
    };
    document.head.appendChild(script);
  });

  return flacLoadPromise;
}

/**
 * Wires the identical PreAmp -> 7-Band EQ -> Channel Mix / Vocal Mode graph
 * onto any BaseAudioContext (shared by live playback and offline export).
 */
export function wireProcessingChain(
  ctx: BaseAudioContext,
  inputNode: AudioNode,
  destination: AudioNode,
  params: {
    preAmpDb: number;
    eqGains: readonly number[];
    leftWeight: number;
    rightWeight: number;
    monoToBothEars: boolean;
    vocalMode: VocalProcessMode;
  },
): void {
  const preAmp = ctx.createGain();
  preAmp.gain.setValueAtTime(dbToLinearGain(params.preAmpDb), 0);
  inputNode.connect(preAmp);

  let current: AudioNode = preAmp;
  for (let i = 0; i < EQ_BAND_FREQUENCIES.length; i++) {
    const eq = ctx.createBiquadFilter();
    eq.type = i === 0 ? 'lowshelf' : i === EQ_BAND_FREQUENCIES.length - 1 ? 'highshelf' : 'peaking';
    eq.frequency.setValueAtTime(EQ_BAND_FREQUENCIES[i], 0);
    eq.Q.setValueAtTime(1.1, 0);
    eq.gain.setValueAtTime(params.eqGains[i] ?? 0, 0);
    current.connect(eq);
    current = eq;
  }

  const splitter = ctx.createChannelSplitter(2);
  const merger = ctx.createChannelMerger(2);
  current.connect(splitter);

  if (params.vocalMode === 'remove') {
    // Phase Cancellation: (L - R) to both ears
    const lGain = ctx.createGain();
    const rGain = ctx.createGain();
    lGain.gain.setValueAtTime(0.707, 0);
    rGain.gain.setValueAtTime(-0.707, 0);
    splitter.connect(lGain, 0);
    splitter.connect(rGain, 1);
    lGain.connect(merger, 0, 0);
    rGain.connect(merger, 0, 0);
    lGain.connect(merger, 0, 1);
    rGain.connect(merger, 0, 1);
  } else if (params.vocalMode === 'enhance') {
    // Experimental Lightweight Vocal Enhance: Mid (L+R)/2 + 200Hz~4kHz bandpass
    const midSum = ctx.createGain();
    midSum.gain.setValueAtTime(0.5, 0);
    splitter.connect(midSum, 0);
    splitter.connect(midSum, 1);

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(200, 0);
    hp.Q.setValueAtTime(0.7, 0);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(4000, 0);
    lp.Q.setValueAtTime(0.7, 0);

    const presence = ctx.createBiquadFilter();
    presence.type = 'peaking';
    presence.frequency.setValueAtTime(1800, 0);
    presence.Q.setValueAtTime(0.9, 0);
    presence.gain.setValueAtTime(4.5, 0);

    midSum.connect(hp);
    hp.connect(lp);
    lp.connect(presence);
    presence.connect(merger, 0, 0);
    presence.connect(merger, 0, 1);
  } else {
    // Arbitrary L/R Channel Mix Matrix
    const matrix = computeChannelMixMatrix(
      params.leftWeight,
      params.rightWeight,
      params.monoToBothEars,
    );
    const ll = ctx.createGain();
    const rl = ctx.createGain();
    const lr = ctx.createGain();
    const rr = ctx.createGain();
    ll.gain.setValueAtTime(matrix.ll, 0);
    rl.gain.setValueAtTime(matrix.rl, 0);
    lr.gain.setValueAtTime(matrix.lr, 0);
    rr.gain.setValueAtTime(matrix.rr, 0);

    splitter.connect(ll, 0);
    splitter.connect(rl, 1);
    splitter.connect(lr, 0);
    splitter.connect(rr, 1);

    ll.connect(merger, 0, 0);
    rl.connect(merger, 0, 0);
    lr.connect(merger, 0, 1);
    rr.connect(merger, 0, 1);
  }

  merger.connect(destination);
}

/**
 * Renders processed audio via OfflineAudioContext (with SignalsmithStretch)
 * and encodes to single-threaded WASM MP3 or FLAC Blob.
 */
export async function exportProcessedAudio(params: AudioExportParams): Promise<Blob> {
  const { channels, sampleRate, speed, totalPitchSemitones, onProgress } = params;
  const srcFrames = channels[0]?.length ?? 0;
  if (srcFrames === 0) {
    throw new Error('Empty audio buffer for export');
  }

  const leftSrc = channels[0];
  const rightSrc = channels.length > 1 ? channels[1] : channels[0];
  const outputFrames = Math.max(1, Math.ceil(srcFrames / speed));

  onProgress?.(5, 'rendering');

  const offlineCtx = new OfflineAudioContext(2, outputFrames, sampleRate);
  const stretch = await createStretchNode(offlineCtx, {
    numberOfInputs: 0,
    numberOfOutputs: 1,
    outputChannelCount: [2],
  });

  await stretch.addBuffers([leftSrc, rightSrc]);
  wireProcessingChain(offlineCtx, stretch, offlineCtx.destination, params);

  stretch.schedule({
    output: 0,
    active: true,
    input: 0,
    rate: speed,
    semitones: totalPitchSemitones,
    loopStart: 0,
    loopEnd: 0,
  });

  onProgress?.(20, 'rendering');
  const renderedBuffer = await offlineCtx.startRendering();
  onProgress?.(55, 'encoding');

  const outL = renderedBuffer.getChannelData(0);
  const outR =
    renderedBuffer.numberOfChannels > 1
      ? renderedBuffer.getChannelData(1)
      : renderedBuffer.getChannelData(0);

  if (params.format === 'mp3') {
    return encodeStereoMp3(outL, outR, sampleRate, params.mp3Bitrate, (p) => {
      onProgress?.(55 + Math.round(p * 45), 'encoding');
    });
  }

  return encodeStereoFlac(outL, outR, sampleRate, (p) => {
    onProgress?.(55 + Math.round(p * 45), 'encoding');
  });
}

async function encodeStereoMp3(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  kbps: Mp3Bitrate,
  onProgress?: (ratio: number) => void,
): Promise<Blob> {
  const encoder = await createMp3Encoder();
  encoder.configure({
    sampleRate,
    channels: 2,
    bitrate: kbps,
  });

  const chunks: Uint8Array<ArrayBuffer>[] = [];
  const blockSize = 16384;
  const total = left.length;

  for (let offset = 0; offset < total; offset += blockSize) {
    const end = Math.min(total, offset + blockSize);
    const encoded = encoder.encode([left.subarray(offset, end), right.subarray(offset, end)]);
    if (encoded.length > 0) {
      chunks.push(new Uint8Array(encoded));
    }
    onProgress?.(end / total);
    if (offset % (blockSize * 8) === 0) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  const finalChunk = encoder.finalize();
  if (finalChunk.length > 0) {
    chunks.push(new Uint8Array(finalChunk));
  }

  return new Blob(chunks, { type: 'audio/mpeg' });
}

async function encodeStereoFlac(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  onProgress?: (ratio: number) => void,
): Promise<Blob> {
  const Flac = await loadLibFlac();
  const totalFrames = left.length;
  const encoder = Flac.create_libflac_encoder(sampleRate, 2, 16, 5, totalFrames, false, 0);
  if (!encoder) {
    throw new Error('Failed to initialize FLAC WASM encoder');
  }

  const chunks: Uint8Array<ArrayBuffer>[] = [];
  const initStatus = Flac.init_encoder_stream(encoder, (encodedData) => {
    if (encodedData && encodedData.length > 0) {
      chunks.push(new Uint8Array(encodedData));
    }
  });

  if (initStatus !== 0) {
    Flac.FLAC__stream_encoder_delete(encoder);
    throw new Error(`FLAC encoder init failed (status ${initStatus})`);
  }

  const blockSize = 16384;
  const interleaved = new Int32Array(blockSize * 2);

  try {
    for (let offset = 0; offset < totalFrames; offset += blockSize) {
      const frames = Math.min(blockSize, totalFrames - offset);
      for (let i = 0; i < frames; i++) {
        const l = Math.max(-1, Math.min(1, left[offset + i]));
        const r = Math.max(-1, Math.min(1, right[offset + i]));
        interleaved[i * 2] = Math.round(l * 32767);
        interleaved[i * 2 + 1] = Math.round(r * 32767);
      }

      const slice = frames === blockSize ? interleaved : interleaved.subarray(0, frames * 2);
      const ok = Flac.FLAC__stream_encoder_process_interleaved(encoder, slice, frames);
      if (!ok) {
        throw new Error('FLAC encoding failed mid-stream');
      }

      onProgress?.((offset + frames) / totalFrames);
      if (offset % (blockSize * 8) === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    Flac.FLAC__stream_encoder_finish(encoder);
  } finally {
    Flac.FLAC__stream_encoder_delete(encoder);
  }

  return new Blob(chunks, { type: 'audio/flac' });
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}
