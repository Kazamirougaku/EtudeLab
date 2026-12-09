// Pure TypeScript audio utilities: WAV RIFF header parsing & chunked PCM decoding,
// waveform downsampling, EQ/dB math, and channel mix matrix (SPEC v1.1.0 §5C).

export const EQ_BAND_FREQUENCIES = [60, 150, 400, 1000, 2400, 6000, 15000] as const;
export const EQ_MIN_DB = -12;
export const EQ_MAX_DB = 12;
export const PLAYER_SPEED_MIN = 0.5;
export const PLAYER_SPEED_MAX = 3.0;

// Anti-OOM thresholds (SPEC v1.1.0 §5C.6)
export const WAV_STREAMING_MAX_PCM_BYTES = 100 * 1024 * 1024; // 100 MB decoded Float32 PCM
export const WAV_STREAMING_MAX_DURATION_SEC = 15 * 60; // 15 minutes
export const FLAC_LONG_FILE_WARN_BYTES = 25 * 1024 * 1024; // ~25MB FLAC -> ~100MB+ Float32 RAM

export interface WavHeaderInfo {
  audioFormat: 1 | 3; // 1 = Integer PCM, 3 = IEEE Float
  numChannels: number;
  sampleRate: number;
  bitsPerSample: number;
  blockAlign: number;
  dataOffset: number;
  dataByteLength: number;
  totalFrames: number;
  durationSec: number;
  estimatedDecodedPcmBytes: number;
}

export function dbToLinearGain(db: number): number {
  return Math.pow(10, db / 20);
}

export function linearGainToDb(gain: number): number {
  if (gain <= 1e-6) return -120;
  return 20 * Math.log10(gain);
}

function readAscii4(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  );
}

/**
 * Parses a RIFF/WAVE header buffer (typically the first 64KB~256KB sliced from a File)
 * to extract PCM format details and exact `data` chunk byte offset for zero-OOM streaming.
 */
export function parseWavHeader(buffer: ArrayBuffer): WavHeaderInfo | null {
  if (buffer.byteLength < 44) return null;
  const view = new DataView(buffer);

  if (readAscii4(view, 0) !== 'RIFF' || readAscii4(view, 8) !== 'WAVE') {
    return null;
  }

  let audioFormat: 1 | 3 | null = null;
  let numChannels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let blockAlign = 0;
  let dataOffset = -1;
  let dataByteLength = 0;

  let offset = 12;
  while (offset + 8 <= buffer.byteLength) {
    const chunkId = readAscii4(view, offset);
    const chunkSize = view.getUint32(offset + 4, true);
    const chunkDataStart = offset + 8;

    if (chunkId === 'fmt ') {
      if (chunkDataStart + 16 > buffer.byteLength) return null;
      const fmtTag = view.getUint16(chunkDataStart, true);
      numChannels = view.getUint16(chunkDataStart + 2, true);
      sampleRate = view.getUint32(chunkDataStart + 4, true);
      blockAlign = view.getUint16(chunkDataStart + 12, true);
      bitsPerSample = view.getUint16(chunkDataStart + 14, true);

      if (fmtTag === 1 || fmtTag === 3) {
        audioFormat = fmtTag;
      } else if (fmtTag === 0xfffe && chunkSize >= 40 && chunkDataStart + 26 <= buffer.byteLength) {
        // WAVE_FORMAT_EXTENSIBLE: check subformat GUID first 2 bytes
        const subFormat = view.getUint16(chunkDataStart + 24, true);
        if (subFormat === 1 || subFormat === 3) {
          audioFormat = subFormat;
        }
      }
    } else if (chunkId === 'data') {
      dataOffset = chunkDataStart;
      dataByteLength = chunkSize;
      break;
    }

    // RIFF chunks are word-aligned (2-byte boundary)
    const paddedSize = chunkSize + (chunkSize & 1);
    const nextOffset = chunkDataStart + paddedSize;
    if (nextOffset <= offset) break;
    offset = nextOffset;
  }

  if (
    audioFormat === null ||
    numChannels <= 0 ||
    sampleRate <= 0 ||
    bitsPerSample <= 0 ||
    blockAlign <= 0 ||
    dataOffset < 0
  ) {
    return null;
  }

  const supportedBits =
    audioFormat === 3 ? bitsPerSample === 32 : [8, 16, 24, 32].includes(bitsPerSample);
  if (!supportedBits) return null;

  const totalFrames = Math.floor(dataByteLength / blockAlign);
  const durationSec = totalFrames / sampleRate;
  const estimatedDecodedPcmBytes = totalFrames * numChannels * 4; // Web Audio Float32 PCM

  return {
    audioFormat,
    numChannels,
    sampleRate,
    bitsPerSample,
    blockAlign,
    dataOffset,
    dataByteLength,
    totalFrames,
    durationSec,
    estimatedDecodedPcmBytes,
  };
}

export function shouldUseStreamingWav(header: WavHeaderInfo): boolean {
  return (
    header.estimatedDecodedPcmBytes > WAV_STREAMING_MAX_PCM_BYTES ||
    header.durationSec > WAV_STREAMING_MAX_DURATION_SEC
  );
}

export function shouldWarnLongFlac(fileName: string, fileSizeBytes: number): boolean {
  return fileName.toLowerCase().endsWith('.flac') && fileSizeBytes > FLAC_LONG_FILE_WARN_BYTES;
}

/**
 * Decodes a raw byte slice from a WAV `data` chunk into normalized Float32Array channels [-1, 1].
 */
export function decodeWavChunkToFloat32(
  rawBytes: ArrayBuffer,
  header: WavHeaderInfo,
): Float32Array[] {
  const { audioFormat, numChannels, bitsPerSample, blockAlign } = header;
  const frameCount = Math.floor(rawBytes.byteLength / blockAlign);
  const bytesPerSample = bitsPerSample / 8;
  const view = new DataView(rawBytes);

  const channels: Float32Array[] = Array.from(
    { length: numChannels },
    () => new Float32Array(frameCount),
  );

  for (let frame = 0; frame < frameCount; frame++) {
    const frameBase = frame * blockAlign;
    for (let ch = 0; ch < numChannels; ch++) {
      const sampleOffset = frameBase + ch * bytesPerSample;
      let sample = 0;

      if (audioFormat === 3 && bitsPerSample === 32) {
        sample = view.getFloat32(sampleOffset, true);
      } else if (bitsPerSample === 16) {
        sample = view.getInt16(sampleOffset, true) / 32768;
      } else if (bitsPerSample === 24) {
        const b0 = view.getUint8(sampleOffset);
        const b1 = view.getUint8(sampleOffset + 1);
        const b2 = view.getUint8(sampleOffset + 2);
        let val = b0 | (b1 << 8) | (b2 << 16);
        if (val & 0x800000) val |= ~0xffffff;
        sample = val / 8388608;
      } else if (bitsPerSample === 32) {
        sample = view.getInt32(sampleOffset, true) / 2147483648;
      } else if (bitsPerSample === 8) {
        sample = (view.getUint8(sampleOffset) - 128) / 128;
      }

      channels[ch][frame] = Math.max(-1, Math.min(1, sample));
    }
  }

  return channels;
}

/**
 * Computes interleaved [min, max] waveform peaks for high-resolution zoomable Canvas display.
 */
export function computeWaveformPeaks(
  channels: readonly Float32Array[],
  binCount: number,
): Float32Array {
  const safeBins = Math.max(1, Math.trunc(binCount));
  const peaks = new Float32Array(safeBins * 2);
  if (channels.length === 0 || channels[0].length === 0) return peaks;

  const totalFrames = channels[0].length;
  const numCh = channels.length;
  const framesPerBin = totalFrames / safeBins;

  for (let bin = 0; bin < safeBins; bin++) {
    const start = Math.floor(bin * framesPerBin);
    const end = Math.min(totalFrames, Math.max(start + 1, Math.floor((bin + 1) * framesPerBin)));
    let minVal = 1;
    let maxVal = -1;

    // Stride inside very large bins for snappy waveform extraction without losing transients
    const span = end - start;
    const step = span > 2048 ? Math.floor(span / 1024) : 1;

    for (let i = start; i < end; i += step) {
      let mixed = 0;
      for (let ch = 0; ch < numCh; ch++) {
        mixed += channels[ch][i];
      }
      mixed /= numCh;
      if (mixed < minVal) minVal = mixed;
      if (mixed > maxVal) maxVal = mixed;
    }

    peaks[bin * 2] = minVal > maxVal ? 0 : minVal;
    peaks[bin * 2 + 1] = minVal > maxVal ? 0 : maxVal;
  }

  return peaks;
}

export interface ChannelMixMatrix {
  /** Left input -> Left output gain */
  ll: number;
  /** Right input -> Left output gain */
  rl: number;
  /** Left input -> Right output gain */
  lr: number;
  /** Right input -> Right output gain */
  rr: number;
}

/**
 * Computes the 2x2 ChannelSplitter -> Gain -> ChannelMerger matrix for arbitrary L/R mixing.
 *
 * - `monoToBothEars = false` (Stereo): L routes to Left ear (`ll = leftWeight`), R routes to Right ear (`rr = rightWeight`).
 * - `monoToBothEars = true` (Mono / Solo-to-both-ears): Both ears receive the weighted sum of L & R,
 *   normalized so that (L=1, R=0) outputs 100% Left to both ears and (L=1, R=1) outputs 0.5*L + 0.5*R to both ears.
 */
export function computeChannelMixMatrix(
  leftWeight: number,
  rightWeight: number,
  monoToBothEars: boolean,
): ChannelMixMatrix {
  const l = Math.max(0, Math.min(1, leftWeight));
  const r = Math.max(0, Math.min(1, rightWeight));

  if (!monoToBothEars) {
    return { ll: l, rl: 0, lr: 0, rr: r };
  }

  const sum = l + r;
  const norm = sum > 1 ? 1 / sum : 1;
  const gL = l * norm;
  const gR = r * norm;
  return { ll: gL, rl: gR, lr: gL, rr: gR };
}

export function formatTimeMMSS(sec: number, showDecimals = false): string {
  if (!Number.isFinite(sec) || sec < 0) return showDecimals ? '00:00.0' : '00:00';
  const totalSec = Math.floor(sec);
  const mins = Math.floor(totalSec / 60);
  const remSec = totalSec % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(remSec).padStart(2, '0');
  if (!showDecimals) return `${mm}:${ss}`;
  const tenths = Math.floor((sec - totalSec) * 10);
  return `${mm}:${ss}.${tenths}`;
}
