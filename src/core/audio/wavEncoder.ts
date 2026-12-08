/**
 * Pure PCM <-> 16-bit WAV utilities.
 * Re-encoding from raw Float32 PCM writes ONLY the minimal 44-byte RIFF/WAVE
 * header (fmt + data), stripping 100% of ID3, LIST/INFO, iXML, and device metadata.
 */

export function encodePcmToWavBuffer(
  samples: Float32Array,
  sampleRate: number,
  numChannels = 1
): ArrayBuffer {
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, 'WAVE');

  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // BitsPerSample = 16

  writeAscii(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    view.setInt16(offset, int16, true);
    offset += 2;
  }

  return buffer;
}

export function encodePcmToWavBlob(
  samples: Float32Array,
  sampleRate: number,
  numChannels = 1
): Blob {
  const buf = encodePcmToWavBuffer(samples, sampleRate, numChannels);
  return new Blob([buf], { type: 'audio/wav' });
}

export interface ParsedWavInfo {
  sampleRate: number;
  numChannels: number;
  bitsPerSample: number;
  dataBytes: number;
  durationSec: number;
  chunkIds: string[];
  samples: Float32Array;
}

export function parseWavBuffer(buffer: ArrayBuffer): ParsedWavInfo {
  const view = new DataView(buffer);
  if (buffer.byteLength < 44) {
    throw new Error('Invalid WAV buffer: too short.');
  }
  const riff = readAscii(view, 0, 4);
  const wave = readAscii(view, 8, 4);
  if (riff !== 'RIFF' || wave !== 'WAVE') {
    throw new Error('Invalid WAV buffer: missing RIFF/WAVE header.');
  }

  const chunkIds: string[] = [];
  let sampleRate = 16000;
  let numChannels = 1;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataBytes = 0;

  let pos = 12;
  while (pos + 8 <= buffer.byteLength) {
    const id = readAscii(view, pos, 4);
    const size = view.getUint32(pos + 4, true);
    chunkIds.push(id);
    if (id === 'fmt ' && size >= 16) {
      numChannels = view.getUint16(pos + 10, true);
      sampleRate = view.getUint32(pos + 12, true);
      bitsPerSample = view.getUint16(pos + 22, true);
    } else if (id === 'data') {
      dataOffset = pos + 8;
      dataBytes = Math.min(size, buffer.byteLength - dataOffset);
    }
    pos += 8 + size + (size % 2);
  }

  if (dataOffset < 0) {
    throw new Error('Invalid WAV buffer: missing data chunk.');
  }

  const totalSamples = Math.floor(dataBytes / (bitsPerSample / 8));
  const samples = new Float32Array(totalSamples);
  if (bitsPerSample === 16) {
    for (let i = 0; i < totalSamples; i++) {
      samples[i] = view.getInt16(dataOffset + i * 2, true) / 32768;
    }
  }

  const durationSec = sampleRate > 0 ? totalSamples / (sampleRate * Math.max(1, numChannels)) : 0;

  return {
    sampleRate,
    numChannels,
    bitsPerSample,
    dataBytes,
    durationSec,
    chunkIds,
    samples,
  };
}

/**
 * Downmix multi-channel AudioBuffer PCM arrays into a single mono Float32Array.
 */
export function mixToMono(channels: Float32Array[]): Float32Array {
  if (channels.length === 0) return new Float32Array(0);
  if (channels.length === 1) return new Float32Array(channels[0]);
  const len = channels[0].length;
  const out = new Float32Array(len);
  const inv = 1 / channels.length;
  for (let c = 0; c < channels.length; c++) {
    const ch = channels[c];
    for (let i = 0; i < len; i++) {
      out[i] += ch[i] * inv;
    }
  }
  return out;
}

/**
 * Linear interpolation resampler with simple box anti-aliasing when downsampling.
 */
export function resamplePcm(
  samples: Float32Array,
  fromRate: number,
  toRate: number
): Float32Array {
  if (fromRate === toRate || samples.length === 0) {
    return new Float32Array(samples);
  }
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.round(samples.length / ratio));
  const out = new Float32Array(outLen);

  if (ratio > 1.5) {
    // Anti-aliasing moving average window when significantly downsampling
    const halfWin = Math.max(1, Math.floor(ratio * 0.5));
    for (let i = 0; i < outLen; i++) {
      const center = i * ratio;
      const start = Math.max(0, Math.floor(center) - halfWin);
      const end = Math.min(samples.length - 1, Math.floor(center) + halfWin);
      let sum = 0;
      let count = 0;
      for (let j = start; j <= end; j++) {
        sum += samples[j];
        count++;
      }
      out[i] = count > 0 ? sum / count : 0;
    }
    return out;
  }

  for (let i = 0; i < outLen; i++) {
    const srcIdx = i * ratio;
    const idx0 = Math.floor(srcIdx);
    const idx1 = Math.min(samples.length - 1, idx0 + 1);
    const frac = srcIdx - idx0;
    out[i] = samples[idx0] * (1 - frac) + samples[idx1] * frac;
  }
  return out;
}

/**
 * Compute normalized peak magnitudes (0..1) for waveform visualization.
 */
export function computeWaveformPeaks(samples: Float32Array, numBars: number): Float32Array {
  const bars = Math.max(1, Math.floor(numBars));
  const peaks = new Float32Array(bars);
  if (samples.length === 0) return peaks;

  const step = samples.length / bars;
  let globalMax = 0.001;
  for (let b = 0; b < bars; b++) {
    const start = Math.floor(b * step);
    const end = Math.min(samples.length, Math.max(start + 1, Math.floor((b + 1) * step)));
    let maxAbs = 0;
    for (let i = start; i < end; i++) {
      const a = Math.abs(samples[i]);
      if (a > maxAbs) maxAbs = a;
    }
    peaks[b] = maxAbs;
    if (maxAbs > globalMax) globalMax = maxAbs;
  }

  // Gentle normalization so quiet recordings still look clear on the waveform
  const gain = globalMax > 0.05 ? 1 / Math.max(0.35, globalMax) : 1;
  for (let b = 0; b < bars; b++) {
    peaks[b] = Math.min(1, peaks[b] * gain);
  }
  return peaks;
}

function writeAscii(view: DataView, offset: number, str: string) {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

function readAscii(view: DataView, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(view.getUint8(offset + i));
  }
  return out;
}
