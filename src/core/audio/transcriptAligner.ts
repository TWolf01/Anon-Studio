import { shiftDateString } from '../rules/dateRules';
import type { Entity, Finding } from '../types';
import type {
  AudioPiiFinding,
  SpokenPiiAction,
  SpokenSegment,
  TranscriptWord,
} from './types';

export interface WhisperWordChunk {
  text: string;
  timestamp: [number | null, number | null];
}

/**
 * Build a clean space-normalized transcript string and indexed TranscriptWord[]
 * from Whisper word-level chunks (or sentence-level fallback chunks).
 */
export function buildTranscriptFromWhisperChunks(
  chunks: WhisperWordChunk[],
  fallbackFullText: string,
  durationSec: number
): { transcriptText: string; words: TranscriptWord[] } {
  const safeDuration = Math.max(0.1, durationSec);

  if (!chunks || chunks.length === 0) {
    return buildUniformTimedWords(fallbackFullText, safeDuration);
  }

  // First flatten any multi-word chunk into individual word entries with interpolated timings
  const expanded: Array<{ text: string; startSec: number; endSec: number }> = [];

  for (let i = 0; i < chunks.length; i++) {
    const ch = chunks[i];
    const raw = (ch.text || '').trim();
    if (!raw) continue;

    const prevEnd = expanded.length > 0 ? expanded[expanded.length - 1].endSec : 0;
    const nextStart =
      chunks[i + 1]?.timestamp?.[0] !== null && chunks[i + 1]?.timestamp?.[0] !== undefined
        ? (chunks[i + 1].timestamp[0] as number)
        : safeDuration;

    const rawStart =
      typeof ch.timestamp?.[0] === 'number' && Number.isFinite(ch.timestamp[0])
        ? Math.max(0, Math.min(safeDuration, ch.timestamp[0]))
        : prevEnd;
    let rawEnd =
      typeof ch.timestamp?.[1] === 'number' && Number.isFinite(ch.timestamp[1])
        ? Math.max(rawStart, Math.min(safeDuration, ch.timestamp[1]))
        : Math.max(rawStart + 0.15, Math.min(safeDuration, nextStart));

    if (rawEnd <= rawStart) {
      rawEnd = Math.min(safeDuration, rawStart + 0.18);
    }

    const subTokens = raw.split(/\s+/).filter(Boolean);
    if (subTokens.length === 1) {
      expanded.push({ text: subTokens[0], startSec: rawStart, endSec: rawEnd });
    } else {
      const totalChars = subTokens.reduce((acc, t) => acc + Math.max(1, t.length), 0);
      let cursor = rawStart;
      const span = Math.max(0.05, rawEnd - rawStart);
      for (const tok of subTokens) {
        const frac = Math.max(1, tok.length) / totalChars;
        const tokEnd = Math.min(safeDuration, cursor + span * frac);
        expanded.push({ text: tok, startSec: cursor, endSec: tokEnd });
        cursor = tokEnd;
      }
    }
  }

  if (expanded.length === 0) {
    return buildUniformTimedWords(fallbackFullText, safeDuration);
  }

  const words: TranscriptWord[] = [];
  let transcriptText = '';

  for (let i = 0; i < expanded.length; i++) {
    const item = expanded[i];
    const isLeadingPunct = /^[,.;:!?%)}\]]+$/.test(item.text);
    const isHyphenOrContractionContinuation =
      /^-[\dA-Za-zÀ-ÖØ-öø-ÿ]/.test(item.text) ||
      /^['’][A-Za-z]/.test(item.text) ||
      (/^\.\d/.test(item.text) && /\d$/.test(transcriptText));
    const prevEndsWithOpenOrHyphen =
      transcriptText.length > 0 && /[-(\[{/]$/.test(transcriptText);

    if (
      transcriptText.length > 0 &&
      !isLeadingPunct &&
      !isHyphenOrContractionContinuation &&
      !prevEndsWithOpenOrHyphen
    ) {
      transcriptText += ' ';
    }
    const startChar = transcriptText.length;
    transcriptText += item.text;
    const endChar = transcriptText.length;

    words.push({
      index: i,
      text: item.text,
      startChar,
      endChar,
      startSec: item.startSec,
      endSec: item.endSec,
    });
  }

  return { transcriptText, words };
}

function buildUniformTimedWords(
  text: string,
  durationSec: number
): { transcriptText: string; words: TranscriptWord[] } {
  const cleaned = text.trim().replace(/\s+/g, ' ');
  if (!cleaned) return { transcriptText: '', words: [] };
  const tokens = cleaned.split(' ');
  const totalChars = tokens.reduce((acc, t) => acc + Math.max(1, t.length), 0);
  const words: TranscriptWord[] = [];
  let charPos = 0;
  let timePos = 0;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const startChar = charPos;
    const endChar = startChar + tok.length;
    const frac = Math.max(1, tok.length) / totalChars;
    const endSec = Math.min(durationSec, timePos + durationSec * frac);
    words.push({
      index: i,
      text: tok,
      startChar,
      endChar,
      startSec: timePos,
      endSec,
    });
    charPos = endChar + 1;
    timePos = endSec;
  }

  return { transcriptText: cleaned, words };
}

/**
 * Re-align word timestamps after the user edits transcript text inline
 * (e.g., fixing an ASR misspelling of a name).
 */
export function reconcileEditedTranscriptWords(
  editedText: string,
  prevWords: TranscriptWord[],
  durationSec: number
): { transcriptText: string; words: TranscriptWord[] } {
  const tokens: Array<{ text: string; startChar: number; endChar: number }> = [];
  const wordRe = /\S+/g;
  let match: RegExpExecArray | null;
  while ((match = wordRe.exec(editedText)) !== null) {
    tokens.push({
      text: match[0],
      startChar: match.index,
      endChar: match.index + match[0].length,
    });
  }

  if (tokens.length === 0) {
    return { transcriptText: editedText, words: [] };
  }
  if (prevWords.length === 0) {
    return buildUniformTimedWords(editedText, Math.max(0.1, durationSec));
  }

  // Same word count -> keep exact 1-to-1 timestamps (most common typo-fix case!)
  if (tokens.length === prevWords.length) {
    return {
      transcriptText: editedText,
      words: tokens.map((t, i) => ({
        index: i,
        text: t.text,
        startChar: t.startChar,
        endChar: t.endChar,
        startSec: prevWords[i].startSec,
        endSec: prevWords[i].endSec,
      })),
    };
  }

  // Different word count -> map proportionally across previous word timeline
  const safeDuration = Math.max(0.1, durationSec);
  const words: TranscriptWord[] = tokens.map((t, i) => {
    const fracStart = i / tokens.length;
    const fracEnd = (i + 1) / tokens.length;
    const pStartIdx = Math.min(prevWords.length - 1, Math.floor(fracStart * prevWords.length));
    const pEndIdx = Math.min(
      prevWords.length - 1,
      Math.max(pStartIdx, Math.ceil(fracEnd * prevWords.length) - 1)
    );
    const startSec = prevWords[pStartIdx]?.startSec ?? fracStart * safeDuration;
    const endSec = Math.max(
      startSec + 0.08,
      prevWords[pEndIdx]?.endSec ?? fracEnd * safeDuration
    );
    return {
      index: i,
      text: t.text,
      startChar: t.startChar,
      endChar: t.endChar,
      startSec: Math.min(safeDuration, startSec),
      endSec: Math.min(safeDuration, endSec),
    };
  });

  return { transcriptText: editedText, words };
}

/**
 * Align text PII findings to TranscriptWord indices and audio start/end timestamps.
 */
export function alignFindingsToWords(
  findings: Finding[],
  words: TranscriptWord[],
  durationSec: number
): AudioPiiFinding[] {
  const safeDuration = Math.max(0.1, durationSec);

  return findings.map((f) => {
    const overlapping = words.filter(
      (w) => w.endChar > f.location.start && w.startChar < f.location.end
    );
    if (overlapping.length > 0) {
      const first = overlapping[0];
      const last = overlapping[overlapping.length - 1];
      return {
        ...f,
        startSec: first.startSec,
        endSec: Math.max(first.startSec + 0.08, last.endSec),
        wordStartIdx: first.index,
        wordEndIdx: last.index,
      };
    }

    // Fallback proportional time estimate if transcript was heavily edited
    const totalChars = Math.max(1, words[words.length - 1]?.endChar ?? 1);
    const startSec = Math.min(safeDuration, (f.location.start / totalChars) * safeDuration);
    const endSec = Math.min(
      safeDuration,
      Math.max(startSec + 0.12, (f.location.end / totalChars) * safeDuration)
    );
    return {
      ...f,
      startSec,
      endSec,
      wordStartIdx: -1,
      wordEndIdx: -1,
    };
  });
}

/**
 * Heuristic EN vs DE detection on transcript text for auto-selecting the matching TTS voice.
 */
export function detectTranscriptLanguage(text: string): 'en' | 'de' {
  const lower = text.toLowerCase();
  if (/[äöüß]/.test(lower)) return 'de';

  const deWords = [
    'und',
    'der',
    'die',
    'das',
    'ich',
    'nicht',
    'mein',
    'meine',
    'bitte',
    'guten',
    'hallo',
    'rufen',
    'nummer',
    'straße',
    'strasse',
    'adresse',
    'vielen',
    'dank',
    'können',
    'haben',
    'wird',
    'auch',
    'für',
  ];
  const enWords = [
    'the',
    'and',
    'my',
    'name',
    'please',
    'call',
    'email',
    'hello',
    'thanks',
    'this',
    'with',
    'from',
    'that',
    'have',
    'your',
    'about',
  ];

  const tokens = lower.split(/[^a-zäöüß]+/).filter(Boolean);
  let deScore = 0;
  let enScore = 0;
  for (const t of tokens) {
    if (deWords.includes(t)) deScore++;
    if (enWords.includes(t)) enScore++;
  }
  return deScore > enScore ? 'de' : 'en';
}

function resolvePseudonymForAudio(
  finding: AudioPiiFinding,
  entity: Entity | undefined,
  dateShiftDays: number
): string {
  if (finding.customReplacement !== undefined && finding.customReplacement !== '') {
    return finding.customReplacement;
  }
  if (finding.category === 'DATE') {
    return shiftDateString(finding.text, dateShiftDays);
  }
  if (entity?.pseudonym) {
    return entity.pseudonym;
  }
  return finding.category === 'PERSON' ? 'someone' : 'redacted';
}

/**
 * Convert transcript + active PII findings into ordered SpokenSegments for local TTS
 * AND a matching anonymized transcript string for display & `.txt` export.
 */
export function buildSpokenAnonymization(opts: {
  transcriptText: string;
  findings: AudioPiiFinding[];
  entities: Entity[];
  defaultAction: SpokenPiiAction;
  dateShiftDays: number;
}): {
  segments: SpokenSegment[];
  anonymizedTranscript: string;
} {
  const { transcriptText, findings, entities, defaultAction, dateShiftDays } = opts;
  const entityMap = new Map(entities.map((e) => [e.id, e]));

  const accepted = findings
    .filter((f) => f.status === 'accepted')
    .sort((a, b) => a.location.start - b.location.start);

  const rawPieces: Array<
    | { kind: 'text'; text: string }
    | { kind: 'beep'; label: string; category: AudioPiiFinding['category'] }
  > = [];

  let cursor = 0;
  let transcriptOut = '';

  for (const f of accepted) {
    const start = Math.max(cursor, Math.min(transcriptText.length, f.location.start));
    const end = Math.max(start, Math.min(transcriptText.length, f.location.end));

    if (start > cursor) {
      const chunk = transcriptText.slice(cursor, start);
      rawPieces.push({ kind: 'text', text: chunk });
      transcriptOut += chunk;
    }

    const action = f.actionOverride ?? defaultAction;
    if (action === 'pseudonymize') {
      const replacement = resolvePseudonymForAudio(f, entityMap.get(f.entityId), dateShiftDays);
      rawPieces.push({ kind: 'text', text: replacement });
      transcriptOut += replacement;
    } else if (action === 'beep') {
      rawPieces.push({ kind: 'beep', label: f.category, category: f.category });
      transcriptOut += `[BEEP:${f.category}]`;
    } else {
      // 'remove' -> omit spoken PII cleanly
      transcriptOut += `[REMOVED]`;
    }

    cursor = end;
  }

  if (cursor < transcriptText.length) {
    const tail = transcriptText.slice(cursor);
    rawPieces.push({ kind: 'text', text: tail });
    transcriptOut += tail;
  }

  // Merge adjacent text segments and clean up double spaces/stray punctuation from removals
  const segments: SpokenSegment[] = [];
  for (const p of rawPieces) {
    if (p.kind === 'text') {
      const prev = segments[segments.length - 1];
      if (prev && prev.kind === 'text') {
        prev.text += p.text;
      } else {
        segments.push({ kind: 'text', text: p.text });
      }
    } else {
      segments.push(p);
    }
  }

  const cleanedSegments: SpokenSegment[] = [];
  for (const seg of segments) {
    if (seg.kind === 'text') {
      const normalized = seg.text
        .replace(/\s{2,}/g, ' ')
        .replace(/\s+([,.;:!?])/g, '$1')
        .trim();
      if (normalized.length > 0) {
        cleanedSegments.push({ kind: 'text', text: normalized });
      }
    } else {
      cleanedSegments.push(seg);
    }
  }

  const anonymizedTranscript = transcriptOut
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .trim();

  return { segments: cleanedSegments, anonymizedTranscript };
}
