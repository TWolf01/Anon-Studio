import {
  normalizeWithSoftLimit,
  stitchSynthesizedAudio,
  timeScaleWsola,
} from '../audio/dspVoiceDisguise';
import { buildSpokenAnonymization } from '../audio/transcriptAligner';
import type {
  AudioPiiFinding,
  SpokenPiiAction,
  SpokenSegment,
  TranscriptWord,
} from '../audio/types';
import type { Entity } from '../types';

export interface TimedSpokenPhrase {
  startSec: number;
  endSec: number;
  segments: SpokenSegment[];
}

/**
 * Group Whisper timed words into natural phrase/sentence windows (splitting at sentence
 * punctuation `.!?` or silence pauses > 0.48s) and build the anonymized SpokenSegments
 * for each window so Artificial Voice stays aligned with the video's visual pacing.
 */
export function buildPhraseSyncedSpokenPlan(opts: {
  transcriptText: string;
  words: TranscriptWord[];
  findings: AudioPiiFinding[];
  entities: Entity[];
  defaultAction: SpokenPiiAction;
  dateShiftDays: number;
  durationSec: number;
}): {
  phrases: TimedSpokenPhrase[];
  anonymizedTranscript: string;
} {
  const full = buildSpokenAnonymization({
    transcriptText: opts.transcriptText,
    findings: opts.findings,
    entities: opts.entities,
    defaultAction: opts.defaultAction,
    dateShiftDays: opts.dateShiftDays,
  });

  if (opts.words.length === 0 || !opts.transcriptText.trim()) {
    return { phrases: [], anonymizedTranscript: full.anonymizedTranscript };
  }

  // Build word-index ranges for each phrase
  const ranges: Array<{ wordStart: number; wordEnd: number }> = [];
  let startIdx = 0;

  const honorificAbbrevRe = /^(?:dr|mr|mrs|ms|prof|st|jr|sr|hr|fr)\.$/i;

  for (let i = 0; i < opts.words.length; i++) {
    const w = opts.words[i];
    const next = opts.words[i + 1];
    const endsSentence =
      /[.!?]["')]*$/.test(w.text) && !honorificAbbrevRe.test(w.text.trim());
    const hasLongPause = next ? next.startSec - w.endSec >= 0.48 : false;

    // Never split in the middle of an active PII finding!
    const splitsFinding = opts.findings.some(
      (f) => f.status === 'accepted' && f.wordStartIdx <= i && f.wordEndIdx > i
    );

    if (!splitsFinding && (endsSentence || hasLongPause || !next)) {
      ranges.push({ wordStart: startIdx, wordEnd: i });
      startIdx = i + 1;
    }
  }
  if (startIdx < opts.words.length) {
    ranges.push({ wordStart: startIdx, wordEnd: opts.words.length - 1 });
  }

  const phrases: TimedSpokenPhrase[] = [];
  for (const r of ranges) {
    const firstW = opts.words[r.wordStart];
    const lastW = opts.words[r.wordEnd];
    const charStart = firstW.startChar;
    const charEnd = lastW.endChar;
    const sliceText = opts.transcriptText.slice(charStart, charEnd);

    // Project findings falling inside this phrase onto slice-local character offsets
    const localFindings: AudioPiiFinding[] = opts.findings
      .filter(
        (f) =>
          f.status === 'accepted' &&
          f.location.start >= charStart &&
          f.location.end <= charEnd
      )
      .map((f) => ({
        ...f,
        location: {
          kind: 'text',
          start: f.location.start - charStart,
          end: f.location.end - charStart,
        },
      }));

    const localPlan = buildSpokenAnonymization({
      transcriptText: sliceText,
      findings: localFindings,
      entities: opts.entities,
      defaultAction: opts.defaultAction,
      dateShiftDays: opts.dateShiftDays,
    });

    if (localPlan.segments.length > 0) {
      phrases.push({
        startSec: Math.max(0, Math.min(opts.durationSec, firstW.startSec)),
        endSec: Math.max(firstW.endSec, Math.min(opts.durationSec, lastW.endSec)),
        segments: localPlan.segments,
      });
    }
  }

  return { phrases, anonymizedTranscript: full.anonymizedTranscript };
}

/**
 * Place synthesized phrase PCMs into an exact `totalDurationSec` output buffer aligned
 * to original Whisper phrase timestamps, gently WSOLA-compressing any phrase that runs
 * longer than its available window so Artificial Voice stays cleanly synced to video.
 */
export function placePhraseSyncedAudio(opts: {
  phrases: Array<{
    startSec: number;
    endSec: number;
    chunks: Array<
      | { kind: 'pcm'; samples: Float32Array }
      | { kind: 'beep'; durationSec?: number }
      | { kind: 'pause'; durationSec: number }
    >;
  }>;
  sampleRate: number;
  totalDurationSec: number;
  pitchSemitones?: number;
}): Float32Array {
  const { sampleRate, totalDurationSec } = opts;
  const totalSamples = Math.max(
    Math.round(sampleRate * 0.25),
    Math.round(totalDurationSec * sampleRate)
  );
  const out = new Float32Array(totalSamples);

  if (opts.phrases.length === 0) return out;

  let writeCursor = 0;

  for (let i = 0; i < opts.phrases.length; i++) {
    const phrase = opts.phrases[i];
    const nextPhrase = opts.phrases[i + 1];

    const stitched = stitchSynthesizedAudio({
      chunks: phrase.chunks,
      sampleRate,
      pitchSemitones: opts.pitchSemitones,
    });
    if (stitched.length === 0) continue;

    // Target start sample respects original Whisper timestamp without overlapping previous phrase
    const desiredStart = Math.max(writeCursor, Math.round(phrase.startSec * sampleRate));
    const maxEndSample = nextPhrase
      ? Math.min(totalSamples, Math.max(desiredStart + Math.round(sampleRate * 0.6), Math.round((nextPhrase.startSec + 0.18) * sampleRate)))
      : totalSamples;

    const availableSamples = Math.max(0, maxEndSample - desiredStart);
    if (availableSamples <= 0) break;

    let fitted = stitched;
    if (stitched.length > availableSamples) {
      // Gently time-compress (down to 0.76x duration, i.e. ~1.3x speaking rate) to stay synced
      const neededScale = availableSamples / stitched.length;
      const clampedScale = Math.max(0.76, Math.min(1.0, neededScale));
      fitted = timeScaleWsola(stitched, sampleRate, clampedScale);
    }

    const copyLen = Math.min(fitted.length, totalSamples - desiredStart);
    if (copyLen <= 0) break;

    // Mix smoothly with tiny 5ms fade at ends
    const fade = Math.min(Math.round(sampleRate * 0.005), Math.floor(copyLen / 4));
    for (let k = 0; k < copyLen; k++) {
      let env = 1;
      if (fade > 0 && k < fade) env = k / fade;
      else if (fade > 0 && k >= copyLen - fade) env = (copyLen - 1 - k) / fade;
      out[desiredStart + k] += fitted[k] * env;
    }

    writeCursor = desiredStart + copyLen;
  }

  return normalizeWithSoftLimit(out, 0.92);
}
