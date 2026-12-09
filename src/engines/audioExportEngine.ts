import { createMp3Encoder } from 'wasm-media-encoders';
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

interface StretchWasmModule {
  _main(): void;
  _presetDefault(channels: number, sampleRate: number): void;
  _inputLatency(): number;
  _outputLatency(): number;
  _setBuffers(channels: number, length: number): number;
  _setTransposeSemitones(semitones: number, tonalityLimit: number): void;
  _setFormantSemitones(semitones: number, compensation: boolean): void;
  _setFormantBase(baseFreqRatio: number): void;
  _seek(inputSamples: number, playbackRate: number): void;
  _process(inputSamples: number, outputSamples: number): void;
  HEAP8: Int8Array;
  exports?: { memory: WebAssembly.Memory };
}

interface StretchGlobalFactory {
  createWasmModule?: () => Promise<StretchWasmModule>;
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

interface WindowWithAudioGlobals extends Window {
  FLAC_SCRIPT_LOCATION?: string;
  Flac?: LibFlacGlobal;
  SignalsmithStretch?: StretchGlobalFactory;
}

let stretchFactoryPromise: Promise<StretchGlobalFactory> | null = null;
let flacLoadPromise: Promise<LibFlacGlobal> | null = null;

function getBaseUrl(): string {
  const baseUrl = import.meta.env.BASE_URL || './';
  return baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
}

/**
 * Loads the standalone unminified `public/worklets/SignalsmithStretch.js` script
 * on the main thread so we can invoke its pure single-threaded WASM engine directly
 * for 100% iOS Safari-safe offline time-stretch & pitch-shift (bypassing WebKit's
 * OfflineAudioContext + AudioWorklet quirks).
 */
function loadStretchWasmFactory(): Promise<StretchGlobalFactory> {
  if (stretchFactoryPromise) return stretchFactoryPromise;

  stretchFactoryPromise = new Promise<StretchGlobalFactory>((resolve, reject) => {
    const win = window as WindowWithAudioGlobals;
    if (win.SignalsmithStretch?.createWasmModule) {
      resolve(win.SignalsmithStretch);
      return;
    }

    const script = document.createElement('script');
    script.src = `${getBaseUrl()}worklets/SignalsmithStretch.js`;
    script.async = true;
    script.onload = () => {
      if (win.SignalsmithStretch?.createWasmModule) {
        resolve(win.SignalsmithStretch);
      } else {
        stretchFactoryPromise = null;
        reject(new Error('SignalsmithStretch WASM factory unavailable'));
      }
    };
    script.onerror = () => {
      stretchFactoryPromise = null;
      reject(new Error('Failed to load SignalsmithStretch WASM script'));
    };
    document.head.appendChild(script);
  });

  return stretchFactoryPromise;
}

function loadLibFlac(): Promise<LibFlacGlobal> {
  if (flacLoadPromise) return flacLoadPromise;

  flacLoadPromise = new Promise<LibFlacGlobal>((resolve, reject) => {
    const win = window as WindowWithAudioGlobals;
    const wasmDir = `${getBaseUrl()}wasm/`;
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
 * Pure single-threaded WASM offline time-stretch & pitch-shift using SignalsmithStretch.
 * Identical DSP algorithm to live AudioWorklet playback, with zero Safari OfflineAudioContext issues.
 */
async function stretchStereoOfflineWasm(
  leftSrc: Float32Array,
  rightSrc: Float32Array,
  sampleRate: number,
  speed: number,
  semitones: number,
  onProgress?: (ratio: number) => void,
): Promise<[Float32Array, Float32Array]> {
  const srcFrames = leftSrc.length;
  const outputFrames = Math.max(1, Math.ceil(srcFrames / speed));

  // Fast bit-exact bypass when speed == 100% and pitch == 0
  if (Math.abs(speed - 1) < 1e-4 && Math.abs(semitones) < 1e-4) {
    onProgress?.(1);
    return [new Float32Array(leftSrc), new Float32Array(rightSrc)];
  }

  const factory = await loadStretchWasmFactory();
  const wasm = await factory.createWasmModule!();
  wasm._main();
  wasm._presetDefault(2, sampleRate);

  const inputLatency = wasm._inputLatency();
  const outputLatency = wasm._outputLatency();
  const bufferLength = inputLatency + outputLatency;
  const lengthBytes = bufferLength * 4;
  const bufferPointer = wasm._setBuffers(2, bufferLength);
  const inPtr0 = bufferPointer;
  const inPtr1 = bufferPointer + lengthBytes;
  const outPtr0 = bufferPointer + lengthBytes * 2;
  const outPtr1 = bufferPointer + lengthBytes * 3;

  wasm._setTransposeSemitones(semitones, 8000 / sampleRate);
  wasm._setFormantSemitones(0, false);
  wasm._setFormantBase(0);

  const outL = new Float32Array(outputFrames);
  const outR = new Float32Array(outputFrames);
  const blockSize = 512;
  const totalBlocks = Math.ceil(outputFrames / blockSize);

  for (let b = 0; b < totalBlocks; b++) {
    const outStart = b * blockSize;
    const count = Math.min(blockSize, outputFrames - outStart);

    // Match SignalsmithStretch AudioWorklet timing formula:
    // outputTime = currentTime + outputLatencySeconds; inputTime = outputTime * rate + inputLatencySeconds
    const inputSamplesEnd = Math.round((outStart + outputLatency) * speed + inputLatency);
    const inputStart = inputSamplesEnd - bufferLength;

    const mem = wasm.exports ? wasm.exports.memory.buffer : wasm.HEAP8.buffer;
    const inBuf0 = new Float32Array(mem, inPtr0, bufferLength);
    const inBuf1 = new Float32Array(mem, inPtr1, bufferLength);

    inBuf0.fill(0);
    inBuf1.fill(0);

    const copySrcStart = Math.max(0, inputStart);
    const copySrcEnd = Math.min(srcFrames, inputSamplesEnd);
    if (copySrcEnd > copySrcStart) {
      const destOffset = copySrcStart - inputStart;
      inBuf0.set(leftSrc.subarray(copySrcStart, copySrcEnd), destOffset);
      inBuf1.set(rightSrc.subarray(copySrcStart, copySrcEnd), destOffset);
    }

    wasm._seek(bufferLength, speed);
    wasm._process(0, count);

    const memAfter = wasm.exports ? wasm.exports.memory.buffer : wasm.HEAP8.buffer;
    const outBuf0 = new Float32Array(memAfter, outPtr0, count);
    const outBuf1 = new Float32Array(memAfter, outPtr1, count);
    outL.set(outBuf0, outStart);
    outR.set(outBuf1, outStart);

    if (b % 32 === 0) {
      onProgress?.((outStart + count) / outputFrames);
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  onProgress?.(1);
  return [outL, outR];
}

/**
 * Wires the identical PreAmp -> 7-Band EQ -> Channel Mix / Vocal Mode graph
 * onto any BaseAudioContext (100% native Web Audio nodes — rock-solid on iOS Safari).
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
 * Renders processed audio completely offline:
 * 1. Direct single-threaded SignalsmithStretch WASM time-stretch & pitch-shift (iOS Safari safe)
 * 2. Native OfflineAudioContext AudioBufferSourceNode -> PreAmp -> 7-Band EQ -> Channel / Vocal chain
 * 3. Single-threaded WASM MP3 or FLAC encoding
 */
export async function exportProcessedAudio(params: AudioExportParams): Promise<Blob> {
  const { channels, sampleRate, speed, totalPitchSemitones, onProgress } = params;
  const srcFrames = channels[0]?.length ?? 0;
  if (srcFrames === 0) {
    throw new Error('Empty audio buffer for export');
  }

  const leftSrc = channels[0];
  const rightSrc = channels.length > 1 ? channels[1] : channels[0];

  onProgress?.(2, 'rendering');

  // Stage 1: Time-stretch & pitch-shift directly via pure single-threaded WASM
  const [stretchedL, stretchedR] = await stretchStereoOfflineWasm(
    leftSrc,
    rightSrc,
    sampleRate,
    speed,
    totalPitchSemitones,
    (ratio) => {
      onProgress?.(2 + Math.round(ratio * 38), 'rendering');
    },
  );

  // Stage 2: Apply PreAmp, 7-Band EQ, Channel Mix & Vocal Mode via native OfflineAudioContext
  const outputFrames = stretchedL.length;
  const offlineCtx = new OfflineAudioContext(2, outputFrames, sampleRate);
  const inputBuffer = offlineCtx.createBuffer(2, outputFrames, sampleRate);
  inputBuffer.getChannelData(0).set(stretchedL);
  inputBuffer.getChannelData(1).set(stretchedR);

  const srcNode = offlineCtx.createBufferSource();
  srcNode.buffer = inputBuffer;
  wireProcessingChain(offlineCtx, srcNode, offlineCtx.destination, params);
  srcNode.start(0);

  onProgress?.(45, 'rendering');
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
