import type { OriginalMaskStyle } from './types';

export interface MaskInterval {
  startSec: number;
  endSec: number;
  style: OriginalMaskStyle;
}

/**
 * WSOLA (Waveform Similarity Overlap-Add) time-scale modification.
 * Stretches or compresses audio duration by `timeScale` without changing pitch.
 */
export function timeScaleWsola(
  input: Float32Array,
  sampleRate: number,
  timeScale: number
): Float32Array {
  if (input.length === 0 || Math.abs(timeScale - 1) < 0.005) {
    return new Float32Array(input);
  }

  const clampedScale = Math.max(0.5, Math.min(2.0, timeScale));
  const winSize = Math.max(256, Math.round(sampleRate * 0.032)); // ~32ms grain
  const halfWin = Math.floor(winSize / 2);
  const synHop = halfWin;
  const anaHop = Math.max(32, Math.round(synHop / clampedScale));
  const searchRadius = Math.max(16, Math.round(sampleRate * 0.008)); // ±8ms similarity search

  // Precompute Hann window
  const hann = new Float32Array(winSize);
  for (let i = 0; i < winSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (winSize - 1)));
  }

  const outLen = Math.max(1, Math.round(input.length * clampedScale));
  const out = new Float32Array(outLen);
  const norm = new Float32Array(outLen);

  let outPos = 0;
  let inPos = 0;
  let prevPickedEnd = 0;

  while (outPos < outLen && inPos < input.length) {
    let bestInPos = inPos;

    // Cross-correlation search around nominal analysis position to align pitch periods
    if (outPos > 0 && prevPickedEnd + halfWin < input.length) {
      const searchStart = Math.max(0, inPos - searchRadius);
      const searchEnd = Math.min(input.length - winSize, inPos + searchRadius);
      if (searchEnd > searchStart) {
        let bestScore = -Infinity;
        // Decimate by 2 for speed while staying phase-accurate
        for (let cand = searchStart; cand <= searchEnd; cand += 2) {
          let corr = 0;
          for (let k = 0; k < halfWin; k += 2) {
            corr += input[prevPickedEnd + k] * input[cand + k];
          }
          if (corr > bestScore) {
            bestScore = corr;
            bestInPos = cand;
          }
        }
      }
    }

    for (let i = 0; i < winSize; i++) {
      const srcIdx = bestInPos + i;
      const dstIdx = outPos + i;
      if (srcIdx >= input.length || dstIdx >= outLen) break;
      const w = hann[i];
      out[dstIdx] += input[srcIdx] * w;
      norm[dstIdx] += w;
    }

    prevPickedEnd = Math.min(input.length - 1, bestInPos + synHop);
    outPos += synHop;
    inPos += anaHop;
  }

  for (let i = 0; i < outLen; i++) {
    if (norm[i] > 1e-4) {
      out[i] /= norm[i];
    }
  }
  return out;
}

/**
 * Pitch-shift mono PCM by `semitones` while preserving exact original duration.
 * Uses WSOLA time-scaling + cubic-free linear resampling back to original length.
 */
export function pitchShiftPreserveDuration(
  input: Float32Array,
  sampleRate: number,
  semitones: number
): Float32Array {
  if (input.length === 0 || Math.abs(semitones) < 0.05) {
    return new Float32Array(input);
  }
  const pitchFactor = Math.pow(2, Math.max(-10, Math.min(10, semitones)) / 12);
  // Time-stretch by pitchFactor, then resample by 1/pitchFactor -> duration unchanged, pitch * pitchFactor
  const stretched = timeScaleWsola(input, sampleRate, pitchFactor);
  const out = new Float32Array(input.length);
  const step = (stretched.length - 1) / Math.max(1, input.length - 1);
  for (let i = 0; i < input.length; i++) {
    const pos = i * step;
    const i0 = Math.floor(pos);
    const i1 = Math.min(stretched.length - 1, i0 + 1);
    const frac = pos - i0;
    out[i] = stretched[i0] * (1 - frac) + stretched[i1] * frac;
  }
  return out;
}

/**
 * Lightweight 2nd-order biquad peaking filter for vocal-tract formant warping.
 */
function applyBiquadPeaking(
  samples: Float32Array,
  sampleRate: number,
  freqHz: number,
  gainDb: number,
  q: number
): Float32Array {
  const clampedFreq = Math.max(80, Math.min(sampleRate * 0.44, freqHz));
  const A = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * clampedFreq) / sampleRate;
  const cosW0 = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);

  const b0 = 1 + alpha * A;
  const b1 = -2 * cosW0;
  const b2 = 1 - alpha * A;
  const a0 = 1 + alpha / A;
  const a1 = -2 * cosW0;
  const a2 = 1 - alpha / A;

  const nb0 = b0 / a0;
  const nb1 = b1 / a0;
  const nb2 = b2 / a0;
  const na1 = a1 / a0;
  const na2 = a2 / a0;

  const out = new Float32Array(samples.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x0 = samples[i];
    const y0 = nb0 * x0 + nb1 * x1 + nb2 * x2 - na1 * y1 - na2 * y2;
    out[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return out;
}

/**
 * Voice disguise DSP for Original Audio Masking mode:
 * Combines duration-preserving WSOLA pitch shift with vocal-tract formant resonance EQ
 * so speaker vocal timbre is strongly masked while speech remains intelligible.
 */
export function applyVoiceDisguise(
  input: Float32Array,
  sampleRate: number,
  pitchSemitones: number,
  formantShift: number
): Float32Array {
  if (input.length === 0) return new Float32Array(0);
  let buf = pitchShiftPreserveDuration(input, sampleRate, pitchSemitones);

  // Formant shift < 1 deepens vocal tract (attenuate upper formants, emphasize lower),
  // > 1 brightens vocal tract (shift spectral emphasis upward).
  const delta = Math.max(-0.35, Math.min(0.35, formantShift - 1));
  if (Math.abs(delta) >= 0.02) {
    const sign = delta > 0 ? 1 : -1;
    const strength = Math.abs(delta) / 0.35; // 0..1
    buf = applyBiquadPeaking(buf, sampleRate, 480, -sign * 4.5 * strength, 1.1);
    buf = applyBiquadPeaking(buf, sampleRate, 1350, sign * 3.8 * strength, 1.4);
    buf = applyBiquadPeaking(buf, sampleRate, 2650, sign * 4.8 * strength, 1.6);
  }

  return normalizeWithSoftLimit(buf, 0.92);
}

/**
 * Generate a clean censor beep tone (default 980 Hz, -13 dBFS) with smooth fade-in/out.
 */
export function generateBeepSamples(
  durationSec: number,
  sampleRate: number,
  freqHz = 980,
  amplitude = 0.22
): Float32Array {
  const len = Math.max(1, Math.round(durationSec * sampleRate));
  const out = new Float32Array(len);
  const fadeSamples = Math.min(Math.floor(len / 3), Math.round(sampleRate * 0.01));
  const twoPiF = (2 * Math.PI * freqHz) / sampleRate;

  for (let i = 0; i < len; i++) {
    let env = 1;
    if (fadeSamples > 0 && i < fadeSamples) {
      env = i / fadeSamples;
    } else if (fadeSamples > 0 && i >= len - fadeSamples) {
      env = (len - 1 - i) / fadeSamples;
    }
    out[i] = Math.sin(twoPiF * i) * amplitude * env;
  }
  return out;
}

/**
 * Merge overlapping or adjacent mask intervals cleanly before rendering.
 */
export function mergeMaskIntervals(
  intervals: MaskInterval[],
  durationSec: number,
  paddingSec: number
): MaskInterval[] {
  if (intervals.length === 0) return [];
  const padded = intervals
    .map((iv) => ({
      startSec: Math.max(0, iv.startSec - paddingSec),
      endSec: Math.min(durationSec, iv.endSec + paddingSec),
      style: iv.style,
    }))
    .filter((iv) => iv.endSec > iv.startSec)
    .sort((a, b) => a.startSec - b.startSec);

  const merged: MaskInterval[] = [];
  for (const iv of padded) {
    const prev = merged[merged.length - 1];
    if (prev && iv.startSec <= prev.endSec + 0.02 && prev.style === iv.style) {
      prev.endSec = Math.max(prev.endSec, iv.endSec);
    } else {
      merged.push({ ...iv });
    }
  }
  return merged;
}

/**
 * Render Original Audio Masking mode:
 * Optional pitch/formant voice disguise + smooth crossfaded PII masking (beep/silence/noise).
 */
export function renderOriginalMaskedAudio(opts: {
  sourceSamples: Float32Array;
  sampleRate: number;
  intervals: MaskInterval[];
  paddingMs: number;
  voiceDisguiseEnabled: boolean;
  voiceDisguisePitchSemitones: number;
  voiceDisguiseFormantShift: number;
}): Float32Array {
  const { sourceSamples, sampleRate } = opts;
  if (sourceSamples.length === 0) return new Float32Array(0);

  const base = opts.voiceDisguiseEnabled
    ? applyVoiceDisguise(
        sourceSamples,
        sampleRate,
        opts.voiceDisguisePitchSemitones,
        opts.voiceDisguiseFormantShift
      )
    : new Float32Array(sourceSamples);

  const durationSec = base.length / sampleRate;
  const merged = mergeMaskIntervals(opts.intervals, durationSec, Math.max(0, opts.paddingMs) / 1000);
  if (merged.length === 0) return base;

  const fadeSamples = Math.round(sampleRate * 0.008); // 8ms de-click crossfade
  const twoPiF = (2 * Math.PI * 980) / sampleRate;

  // Deterministic PRNG for soft comfort noise
  let rng = 0x51a7c3d1;
  const nextNoise = () => {
    rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
    return (rng / 0xffffffff) * 2 - 1;
  };

  for (const iv of merged) {
    const sIdx = Math.max(0, Math.floor(iv.startSec * sampleRate));
    const eIdx = Math.min(base.length, Math.ceil(iv.endSec * sampleRate));
    const spanLen = eIdx - sIdx;
    if (spanLen <= 0) continue;

    const fade = Math.min(fadeSamples, Math.floor(spanLen / 3));
    let lpState = 0;

    for (let i = 0; i < spanLen; i++) {
      let maskAlpha = 1;
      if (fade > 0 && i < fade) {
        maskAlpha = i / fade;
      } else if (fade > 0 && i >= spanLen - fade) {
        maskAlpha = (spanLen - 1 - i) / fade;
      }

      let replacement = 0;
      if (iv.style === 'beep') {
        replacement = Math.sin(twoPiF * i) * 0.22;
      } else if (iv.style === 'noise') {
        // Soft low-passed comfort noise
        lpState = lpState * 0.85 + nextNoise() * 0.15;
        replacement = lpState * 0.12;
      } else {
        replacement = 0;
      }

      const idx = sIdx + i;
      base[idx] = base[idx] * (1 - maskAlpha) + replacement * maskAlpha;
    }
  }

  return base;
}

/**
 * Stitch synthesized TTS audio chunks, inline censor beeps, and pauses into one clean PCM buffer.
 */
export function stitchSynthesizedAudio(opts: {
  chunks: Array<
    | { kind: 'pcm'; samples: Float32Array }
    | { kind: 'beep'; durationSec?: number }
    | { kind: 'pause'; durationSec: number }
  >;
  sampleRate: number;
  pitchSemitones?: number;
}): Float32Array {
  const { sampleRate } = opts;
  const pieces: Float32Array[] = [];
  const gapSamples = Math.round(sampleRate * 0.055);
  const smallGap = new Float32Array(gapSamples);

  for (let i = 0; i < opts.chunks.length; i++) {
    const c = opts.chunks[i];
    if (c.kind === 'pcm') {
      if (c.samples.length === 0) continue;
      const trimmed = trimSilence(c.samples, sampleRate, 0.008, 0.04);
      const pitched =
        opts.pitchSemitones && Math.abs(opts.pitchSemitones) >= 0.1
          ? pitchShiftPreserveDuration(trimmed, sampleRate, opts.pitchSemitones)
          : trimmed;
      pieces.push(pitched);
    } else if (c.kind === 'beep') {
      if (pieces.length > 0) pieces.push(smallGap);
      pieces.push(generateBeepSamples(c.durationSec ?? 0.34, sampleRate));
      pieces.push(smallGap);
    } else if (c.kind === 'pause') {
      const len = Math.max(1, Math.round(c.durationSec * sampleRate));
      pieces.push(new Float32Array(len));
    }
  }

  if (pieces.length === 0) {
    return new Float32Array(Math.round(sampleRate * 0.25));
  }

  // Add brief 80ms lead-in and 150ms tail padding
  const lead = new Float32Array(Math.round(sampleRate * 0.08));
  const tail = new Float32Array(Math.round(sampleRate * 0.15));
  const all = [lead, ...pieces, tail];

  let totalLen = 0;
  for (const p of all) totalLen += p.length;
  const out = new Float32Array(totalLen);
  let offset = 0;
  for (const p of all) {
    out.set(p, offset);
    offset += p.length;
  }

  return normalizeWithSoftLimit(out, 0.92);
}

function trimSilence(
  samples: Float32Array,
  sampleRate: number,
  threshold: number,
  keepPadSec: number
): Float32Array {
  let start = 0;
  while (start < samples.length && Math.abs(samples[start]) < threshold) {
    start++;
  }
  let end = samples.length - 1;
  while (end > start && Math.abs(samples[end]) < threshold) {
    end--;
  }
  if (end <= start) return samples;
  const pad = Math.round(sampleRate * keepPadSec);
  const s = Math.max(0, start - pad);
  const e = Math.min(samples.length, end + pad);
  return samples.subarray(s, e);
}

export function normalizeWithSoftLimit(samples: Float32Array, targetPeak = 0.92): Float32Array {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]);
    if (a > peak) peak = a;
  }
  if (peak < 1e-4) return samples;
  const gain = peak > targetPeak ? targetPeak / peak : Math.min(1.8, targetPeak / peak);
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i] * gain;
    out[i] = Math.max(-1, Math.min(1, v));
  }
  return out;
}
