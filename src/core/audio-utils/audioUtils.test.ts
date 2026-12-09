import { describe, expect, it } from 'vitest';
import {
  computeChannelMixMatrix,
  computeWaveformPeaks,
  dbToLinearGain,
  decodeWavChunkToFloat32,
  formatTimeMMSS,
  linearGainToDb,
  parseWavHeader,
  shouldUseStreamingWav,
  shouldWarnLongFlac,
} from './index';

function buildSyntheticWav16Bit(
  sampleRate: number,
  numChannels: number,
  samplesPerChannel: number,
  includeJunkChunk = false,
): ArrayBuffer {
  const bitsPerSample = 16;
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = samplesPerChannel * blockAlign;
  const junkSize = includeJunkChunk ? 10 : 0; // plus 8 byte chunk header
  const totalSize = 12 + (includeJunkChunk ? 8 + junkSize : 0) + 24 + 8 + dataSize;

  const buf = new ArrayBuffer(totalSize);
  const view = new DataView(buf);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, totalSize - 8, true);
  writeStr(8, 'WAVE');

  let pos = 12;
  if (includeJunkChunk) {
    writeStr(pos, 'JUNK');
    view.setUint32(pos + 4, junkSize, true);
    pos += 8 + junkSize;
  }

  writeStr(pos, 'fmt ');
  view.setUint32(pos + 4, 16, true);
  view.setUint16(pos + 8, 1, true); // PCM
  view.setUint16(pos + 10, numChannels, true);
  view.setUint32(pos + 12, sampleRate, true);
  view.setUint32(pos + 16, sampleRate * blockAlign, true);
  view.setUint16(pos + 20, blockAlign, true);
  view.setUint16(pos + 22, bitsPerSample, true);
  pos += 24;

  writeStr(pos, 'data');
  view.setUint32(pos + 4, dataSize, true);
  pos += 8;

  for (let i = 0; i < samplesPerChannel; i++) {
    const val = Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 16384);
    for (let ch = 0; ch < numChannels; ch++) {
      view.setInt16(pos, ch === 0 ? val : -val, true);
      pos += 2;
    }
  }

  return buf;
}

describe('core/audio-utils — WAV header parsing, chunk decode, waveform & mix matrix', () => {
  it('parses standard WAV headers including non-data metadata chunks (JUNK)', () => {
    const wav = buildSyntheticWav16Bit(44100, 2, 1000, true);
    const header = parseWavHeader(wav);
    expect(header).not.toBeNull();
    expect(header?.audioFormat).toBe(1);
    expect(header?.numChannels).toBe(2);
    expect(header?.sampleRate).toBe(44100);
    expect(header?.bitsPerSample).toBe(16);
    expect(header?.totalFrames).toBe(1000);
    expect(header?.durationSec).toBeCloseTo(1000 / 44100, 6);
    expect(shouldUseStreamingWav(header!)).toBe(false);
  });

  it('decodes 16-bit stereo WAV chunks accurately to normalized Float32 channels', () => {
    const wav = buildSyntheticWav16Bit(48000, 2, 256, false);
    const header = parseWavHeader(wav)!;
    const rawData = wav.slice(header.dataOffset, header.dataOffset + header.dataByteLength);
    const channels = decodeWavChunkToFloat32(rawData, header);

    expect(channels).toHaveLength(2);
    expect(channels[0]).toHaveLength(256);
    // Right channel is inverted relative to left in synthetic test
    expect(channels[0][10]).toBeCloseTo(-channels[1][10], 4);
  });

  it('triggers anti-OOM streaming flag for long WAVs and memory warning for long FLACs', () => {
    expect(
      shouldUseStreamingWav({
        audioFormat: 1,
        numChannels: 2,
        sampleRate: 44100,
        bitsPerSample: 16,
        blockAlign: 4,
        dataOffset: 44,
        dataByteLength: 44100 * 4 * 1200,
        totalFrames: 44100 * 1200,
        durationSec: 1200, // 20 minutes
        estimatedDecodedPcmBytes: 44100 * 1200 * 8,
      }),
    ).toBe(true);

    expect(shouldWarnLongFlac('concert.flac', 30 * 1024 * 1024)).toBe(true);
    expect(shouldWarnLongFlac('song.flac', 12 * 1024 * 1024)).toBe(false);
    expect(shouldWarnLongFlac('concert.mp3', 30 * 1024 * 1024)).toBe(false);
  });

  it('downsamples waveform peaks into [min, max] bins', () => {
    const ch = new Float32Array([0, 0.5, -0.8, 0.2, 0.9, -0.3, 0.1, -0.1]);
    const peaks = computeWaveformPeaks([ch], 2);
    expect(peaks).toHaveLength(4);
    expect(peaks[0]).toBeCloseTo(-0.8, 5);
    expect(peaks[1]).toBeCloseTo(0.5, 5);
    expect(peaks[2]).toBeCloseTo(-0.3, 5);
    expect(peaks[3]).toBeCloseTo(0.9, 5);
  });

  it('computes stereo, solo-to-both-ears, and mono channel mix matrices cleanly', () => {
    // Stereo full
    expect(computeChannelMixMatrix(1, 1, false)).toEqual({ ll: 1, rl: 0, lr: 0, rr: 1 });
    // Left only to both ears
    expect(computeChannelMixMatrix(1, 0, true)).toEqual({ ll: 1, rl: 0, lr: 1, rr: 0 });
    // Right only to both ears
    expect(computeChannelMixMatrix(0, 1, true)).toEqual({ ll: 0, rl: 1, lr: 0, rr: 1 });
    // Mono (L+R)/2 to both ears
    expect(computeChannelMixMatrix(1, 1, true)).toEqual({ ll: 0.5, rl: 0.5, lr: 0.5, rr: 0.5 });
  });

  it('converts dB/linear gain and formats timestamps', () => {
    expect(dbToLinearGain(0)).toBeCloseTo(1, 6);
    expect(dbToLinearGain(6)).toBeCloseTo(1.9953, 3);
    expect(linearGainToDb(0.5)).toBeCloseTo(-6.0206, 3);
    expect(formatTimeMMSS(125.67, true)).toBe('02:05.6');
    expect(formatTimeMMSS(65, false)).toBe('01:05');
  });

  it('decodes 24-bit integer and 32-bit IEEE float WAV chunks accurately', () => {
    // 24-bit mono 2 frames: +0.5 (~4194304) and -0.5 (~-4194304)
    const buf24 = new ArrayBuffer(6);
    const v24 = new DataView(buf24);
    // +4194304 = 0x400000 -> LE bytes: 0x00, 0x00, 0x40
    v24.setUint8(0, 0x00);
    v24.setUint8(1, 0x00);
    v24.setUint8(2, 0x40);
    // -4194304 = 0xC00000 -> LE bytes: 0x00, 0x00, 0xC0
    v24.setUint8(3, 0x00);
    v24.setUint8(4, 0x00);
    v24.setUint8(5, 0xc0);

    const ch24 = decodeWavChunkToFloat32(buf24, {
      audioFormat: 1,
      numChannels: 1,
      sampleRate: 48000,
      bitsPerSample: 24,
      blockAlign: 3,
      dataOffset: 44,
      dataByteLength: 6,
      totalFrames: 2,
      durationSec: 2 / 48000,
      estimatedDecodedPcmBytes: 8,
    });
    expect(ch24[0][0]).toBeCloseTo(0.5, 4);
    expect(ch24[0][1]).toBeCloseTo(-0.5, 4);

    // 32-bit IEEE float stereo 1 frame
    const bufF32 = new ArrayBuffer(8);
    const vF32 = new DataView(bufF32);
    vF32.setFloat32(0, 0.75, true);
    vF32.setFloat32(4, -0.25, true);
    const chF32 = decodeWavChunkToFloat32(bufF32, {
      audioFormat: 3,
      numChannels: 2,
      sampleRate: 48000,
      bitsPerSample: 32,
      blockAlign: 8,
      dataOffset: 44,
      dataByteLength: 8,
      totalFrames: 1,
      durationSec: 1 / 48000,
      estimatedDecodedPcmBytes: 8,
    });
    expect(chF32[0][0]).toBeCloseTo(0.75, 5);
    expect(chF32[1][0]).toBeCloseTo(-0.25, 5);
  });
});
