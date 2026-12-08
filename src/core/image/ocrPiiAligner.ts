import { CATEGORY_META_MAP } from '../categories';
import { mergeDetections } from '../mergeFindings';
import { runRuleDetectors } from '../rules';
import type { PiiCategory, RawDetection } from '../types';
import type { ImageFinding, ImageRect, OcrWord } from './types';

export interface IndexedOcrWord extends OcrWord {
  charStart: number;
  charEnd: number;
}

export interface ReconstructedOcrText {
  text: string;
  words: IndexedOcrWord[];
}

function splitRawLineByHorizontalGaps<T extends OcrWord>(lineWords: T[]): T[][] {
  if (lineWords.length <= 1) return lineWords.length ? [lineWords] : [];
  const sorted = [...lineWords].sort((a, b) => a.bbox.x - b.bbox.x);
  const avgHeight =
    sorted.reduce((sum, w) => sum + w.bbox.height, 0) / Math.max(1, sorted.length);
  const maxGap = Math.max(48, avgHeight * 3.5);

  const clusters: T[][] = [[sorted[0]]];
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    const gap = curr.bbox.x - (prev.bbox.x + prev.bbox.width);
    if (gap > maxGap) {
      clusters.push([curr]);
    } else {
      clusters[clusters.length - 1].push(curr);
    }
  }
  return clusters;
}

function isIsolatedPhotoNoiseCluster(cluster: OcrWord[]): boolean {
  if (cluster.length === 0) return true;
  const joined = cluster.map((w) => w.text.trim()).join(' ').trim();
  if (!joined) return true;
  const avgConf =
    cluster.reduce((sum, w) => sum + w.confidence, 0) / cluster.length;

  // Pure punctuation / symbol smudge with no letters or digits
  if (!/[\p{L}\p{N}]/u.test(joined)) return true;

  // Single 1-2 character isolated cluster with mediocre confidence (common on photos/clothing)
  if (cluster.length === 1 && joined.length <= 2 && avgConf < 84) return true;

  // Low-confidence tiny photo hallucinations (e.g. "if ae", "r pe", "Fi Dy ted")
  if (joined.length <= 5 && avgConf < 78) return true;
  if (avgConf < 68 && cluster.every((w) => w.text.trim().length <= 4)) return true;

  return false;
}

/**
 * Reconstruct clean line-structured text from OCR words while recording the
 * exact UTF-16 character range [charStart, charEnd) of every OCR word.
 * Splits wide horizontal column gaps onto separate lines and strips isolated
 * low-confidence photographic noise so adjacent columns/portraits never corrupt
 * multi-word names or bylines.
 */
export function buildOcrTextIndex(words: OcrWord[]): ReconstructedOcrText {
  const validWords = words.filter((w) => w.text.trim().length > 0);
  if (validWords.length === 0) {
    return { text: '', words: [] };
  }

  // Group by lineIndex preserving reading order (left-to-right within a line)
  const lineGroups = new Map<number, OcrWord[]>();
  for (const word of validWords) {
    const group = lineGroups.get(word.lineIndex) ?? [];
    group.push(word);
    lineGroups.set(word.lineIndex, group);
  }

  const sortedLineIds = [...lineGroups.keys()].sort((a, b) => a - b);
  const cleanSegments: OcrWord[][] = [];

  for (const lineId of sortedLineIds) {
    const lineWords = lineGroups.get(lineId) ?? [];
    const clusters = splitRawLineByHorizontalGaps(lineWords);
    for (const cluster of clusters) {
      if (clusters.length > 1 && isIsolatedPhotoNoiseCluster(cluster)) {
        continue;
      }
      if (clusters.length === 1 && isIsolatedPhotoNoiseCluster(cluster)) {
        continue;
      }
      cleanSegments.push(cluster);
    }
  }

  const parts: string[] = [];
  const indexed: IndexedOcrWord[] = [];
  let cursor = 0;

  for (let si = 0; si < cleanSegments.length; si++) {
    const segWords = cleanSegments[si];
    if (si > 0) {
      parts.push('\n');
      cursor += 1;
    }
    for (let wi = 0; wi < segWords.length; wi++) {
      const word = segWords[wi];
      const cleaned = word.text.trim();
      if (wi > 0) {
        parts.push(' ');
        cursor += 1;
      }
      const charStart = cursor;
      const charEnd = cursor + cleaned.length;
      parts.push(cleaned);
      cursor = charEnd;
      indexed.push({
        ...word,
        text: cleaned,
        lineIndex: si + 1,
        charStart,
        charEnd,
      });
    }
  }

  return {
    text: parts.join(''),
    words: indexed,
  };
}

function mergeWordBboxes(
  words: IndexedOcrWord[],
  imageWidth: number,
  imageHeight: number,
  padPx = 4
): ImageRect {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const w of words) {
    minX = Math.min(minX, w.bbox.x);
    minY = Math.min(minY, w.bbox.y);
    maxX = Math.max(maxX, w.bbox.x + w.bbox.width);
    maxY = Math.max(maxY, w.bbox.y + w.bbox.height);
  }

  const x1 = Math.max(0, Math.floor(minX - padPx));
  const y1 = Math.max(0, Math.floor(minY - padPx));
  const x2 = Math.min(imageWidth, Math.ceil(maxX + padPx));
  const y2 = Math.min(imageHeight, Math.ceil(maxY + padPx));

  return {
    x: x1,
    y: y1,
    width: Math.max(4, x2 - x1),
    height: Math.max(4, y2 - y1),
  };
}

/**
 * Clamp a word's bbox horizontally when a PII span only covers part of a single
 * OCR token (e.g., "Email:clara@example.com" when OCR merged the label and value).
 */
function sliceWordRectForSpan(
  word: IndexedOcrWord,
  spanStart: number,
  spanEnd: number
): IndexedOcrWord {
  const overlapStart = Math.max(word.charStart, spanStart);
  const overlapEnd = Math.min(word.charEnd, spanEnd);
  const wordLen = Math.max(1, word.charEnd - word.charStart);

  if (overlapStart <= word.charStart && overlapEnd >= word.charEnd) {
    return word;
  }

  const startRatio = (overlapStart - word.charStart) / wordLen;
  const endRatio = (overlapEnd - word.charStart) / wordLen;
  const slicedX = word.bbox.x + word.bbox.width * startRatio;
  const slicedW = Math.max(4, word.bbox.width * (endRatio - startRatio));

  return {
    ...word,
    bbox: {
      x: slicedX,
      y: word.bbox.y,
      width: slicedW,
      height: word.bbox.height,
    },
  };
}

/**
 * Map detected text PII spans (from deterministic rules + optional NER ML model)
 * onto tight per-line bounding rectangles over the source image.
 */
export function buildOcrPiiFindings(
  ocrIndex: ReconstructedOcrText,
  mlDetections: RawDetection[],
  imageWidth: number,
  imageHeight: number,
  disabledCategories?: Set<PiiCategory>
): ImageFinding[] {
  if (!ocrIndex.text || ocrIndex.words.length === 0) return [];

  const ruleDetections = runRuleDetectors(ocrIndex.text);
  const merged = mergeDetections(ocrIndex.text, 'ocr_img', [...ruleDetections, ...mlDetections], []);

  const findings: ImageFinding[] = [];
  let seq = 0;

  for (const det of merged) {
    if (disabledCategories?.has(det.category)) continue;

    // Pronouns are disabled by default just like in Text mode
    if (!disabledCategories && det.category === 'PRONOUN') continue;

    const spanStart = det.location.start;
    const spanEnd = det.location.end;

    const overlappingWords = ocrIndex.words
      .filter((w) => w.charEnd > spanStart && w.charStart < spanEnd)
      .map((w) => sliceWordRectForSpan(w, spanStart, spanEnd));

    if (overlappingWords.length === 0) continue;

    // Group overlapping words by OCR line so multi-line PII doesn't cover unrelated gaps
    const byLine = new Map<number, IndexedOcrWord[]>();
    for (const w of overlappingWords) {
      const list = byLine.get(w.lineIndex) ?? [];
      list.push(w);
      byLine.set(w.lineIndex, list);
    }

    const categoryMeta = CATEGORY_META_MAP[det.category];
    const lineIds = [...byLine.keys()].sort((a, b) => a - b);

    for (const lineId of lineIds) {
      const lineWords = byLine.get(lineId) ?? [];
      if (lineWords.length === 0) continue;
      const rect = mergeWordBboxes(lineWords, imageWidth, imageHeight, 4);
      const snippet =
        lineIds.length === 1
          ? ocrIndex.text.slice(spanStart, spanEnd)
          : lineWords.map((w) => w.text).join(' ');

      findings.push({
        id: `img_pii_${++seq}`,
        kind: 'ocr-pii',
        category: det.category,
        label: categoryMeta?.shortLabel ?? det.category,
        extractedText: snippet,
        rect,
        confidence: det.confidence,
        source: det.source === 'ml' ? 'ocr-ml' : 'ocr-rule',
        status: 'active',
      });
    }
  }

  return findings;
}

/**
 * Split words on the same OCR line into horizontal clusters when there is a
 * large empty gap between columns or between a stray photo artifact and text.
 */
function splitLineByHorizontalGaps(lineWords: IndexedOcrWord[]): IndexedOcrWord[][] {
  if (lineWords.length <= 1) return lineWords.length ? [lineWords] : [];
  const sorted = [...lineWords].sort((a, b) => a.bbox.x - b.bbox.x);
  const avgHeight =
    sorted.reduce((sum, w) => sum + w.bbox.height, 0) / Math.max(1, sorted.length);
  const maxGap = Math.max(48, avgHeight * 3.5);

  const clusters: IndexedOcrWord[][] = [[sorted[0]]];
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    const gap = curr.bbox.x - (prev.bbox.x + prev.bbox.width);
    if (gap > maxGap) {
      clusters.push([curr]);
    } else {
      clusters[clusters.length - 1].push(curr);
    }
  }
  return clusters;
}

/**
 * Group all OCR words by line (splitting across wide column gaps) into tight
 * rectangles for the "Redact All Text" mode.
 */
export function buildAllOcrTextFindings(
  ocrIndex: ReconstructedOcrText,
  imageWidth: number,
  imageHeight: number
): ImageFinding[] {
  if (ocrIndex.words.length === 0) return [];

  const byLine = new Map<number, IndexedOcrWord[]>();
  for (const w of ocrIndex.words) {
    // Skip single-char low-confidence smudges from photographic areas
    if (w.text.length <= 1 && w.confidence < 60) continue;
    const list = byLine.get(w.lineIndex) ?? [];
    list.push(w);
    byLine.set(w.lineIndex, list);
  }

  const sortedLineIds = [...byLine.keys()].sort((a, b) => a - b);
  const findings: ImageFinding[] = [];
  let seq = 0;

  for (const lineId of sortedLineIds) {
    const lineWords = byLine.get(lineId) ?? [];
    for (const cluster of splitLineByHorizontalGaps(lineWords)) {
      if (cluster.length === 0) continue;
      // Drop isolated single-punctuation or 1-char noise clusters
      const joined = cluster.map((w) => w.text).join(' ').trim();
      if (joined.length <= 1 && cluster[0].confidence < 75) continue;

      const avgConf =
        cluster.reduce((sum, w) => sum + w.confidence, 0) / cluster.length;
      findings.push({
        id: `img_ocrline_${++seq}`,
        kind: 'ocr-text',
        label: 'Detected Text',
        extractedText: joined,
        rect: mergeWordBboxes(cluster, imageWidth, imageHeight, 4),
        confidence: Number((avgConf / 100).toFixed(3)),
        source: 'ocr-all',
        status: 'active',
      });
    }
  }

  return findings;
}

/**
 * Return the active finding covering an OCR word (if >= 55% of the word's area
 * overlaps that finding), or null if the word is currently unredacted.
 */
export function findCoveringActiveFinding(
  word: IndexedOcrWord,
  findings: ImageFinding[]
): ImageFinding | null {
  const wordArea = Math.max(1, word.bbox.width * word.bbox.height);
  for (const f of findings) {
    if (f.status !== 'active') continue;
    const ix1 = Math.max(word.bbox.x, f.rect.x);
    const iy1 = Math.max(word.bbox.y, f.rect.y);
    const ix2 = Math.min(word.bbox.x + word.bbox.width, f.rect.x + f.rect.width);
    const iy2 = Math.min(word.bbox.y + word.bbox.height, f.rect.y + f.rect.height);
    if (ix2 <= ix1 || iy2 <= iy1) continue;
    const interArea = (ix2 - ix1) * (iy2 - iy1);
    if (interArea / wordArea >= 0.55) {
      return f;
    }
  }
  return null;
}

export interface OcrPhraseMatch {
  rect: ImageRect;
  text: string;
  wordIndices: number[];
  alreadyCovered: boolean;
}

/**
 * Build tight per-line bounding boxes for an arbitrary set of OCR word indices
 * (e.g. a clicked word or Shift+click multi-word phrase selection).
 */
export function buildBoxesForOcrWordIndices(
  ocrIndex: ReconstructedOcrText,
  wordIndices: number[],
  imageWidth: number,
  imageHeight: number
): Array<{ rect: ImageRect; text: string; wordIndices: number[] }> {
  const uniqueSorted = [...new Set(wordIndices)]
    .filter((i) => i >= 0 && i < ocrIndex.words.length)
    .sort((a, b) => a - b);

  if (uniqueSorted.length === 0) return [];

  // Group selected words by lineIndex
  const byLine = new Map<number, Array<{ idx: number; word: IndexedOcrWord }>>();
  for (const idx of uniqueSorted) {
    const word = ocrIndex.words[idx];
    const list = byLine.get(word.lineIndex) ?? [];
    list.push({ idx, word });
    byLine.set(word.lineIndex, list);
  }

  const out: Array<{ rect: ImageRect; text: string; wordIndices: number[] }> = [];
  for (const lineId of [...byLine.keys()].sort((a, b) => a - b)) {
    const items = byLine.get(lineId) ?? [];
    if (items.length === 0) continue;
    const words = items.map((x) => x.word);
    out.push({
      rect: mergeWordBboxes(words, imageWidth, imageHeight, 4),
      text: words.map((w) => w.text).join(' '),
      wordIndices: items.map((x) => x.idx),
    });
  }
  return out;
}

/**
 * Search reconstructed OCR text case-insensitively for a word, handle (e.g. "@gdb"),
 * or multi-word phrase (e.g. "Greg Brockman") and map every occurrence back to tight
 * pixel bounding boxes on the image.
 */
export function findOcrPhraseMatches(
  ocrIndex: ReconstructedOcrText,
  rawQuery: string,
  imageWidth: number,
  imageHeight: number,
  existingFindings: ImageFinding[] = []
): OcrPhraseMatch[] {
  const query = rawQuery.trim().replace(/\s+/g, ' ');
  if (query.length < 2 || !ocrIndex.text || ocrIndex.words.length === 0) {
    return [];
  }

  const lowerText = ocrIndex.text.toLowerCase();
  const lowerQuery = query.toLowerCase();
  const matches: OcrPhraseMatch[] = [];

  let searchFrom = 0;
  while (searchFrom < lowerText.length) {
    const pos = lowerText.indexOf(lowerQuery, searchFrom);
    if (pos === -1) break;
    const end = pos + lowerQuery.length;
    searchFrom = end;

    // Collect overlapping OCR words and their indices
    const matchedIndices: number[] = [];
    const matchedWords: IndexedOcrWord[] = [];
    for (let i = 0; i < ocrIndex.words.length; i++) {
      const w = ocrIndex.words[i];
      if (w.charEnd > pos && w.charStart < end) {
        matchedIndices.push(i);
        matchedWords.push(sliceWordRectForSpan(w, pos, end));
      }
    }
    if (matchedWords.length === 0) continue;

    // Group by line in case a phrase wraps across lines
    const byLine = new Map<number, Array<{ idx: number; word: IndexedOcrWord }>>();
    for (let k = 0; k < matchedWords.length; k++) {
      const w = matchedWords[k];
      const idx = matchedIndices[k];
      const list = byLine.get(w.lineIndex) ?? [];
      list.push({ idx, word: w });
      byLine.set(w.lineIndex, list);
    }

    for (const lineId of [...byLine.keys()].sort((a, b) => a - b)) {
      const items = byLine.get(lineId) ?? [];
      const lineWords = items.map((x) => x.word);
      const rect = mergeWordBboxes(lineWords, imageWidth, imageHeight, 4);
      const alreadyCovered = items.every(
        (x) => findCoveringActiveFinding(ocrIndex.words[x.idx], existingFindings) !== null
      );
      matches.push({
        rect,
        text: byLine.size === 1 ? ocrIndex.text.slice(pos, end) : lineWords.map((w) => w.text).join(' '),
        wordIndices: items.map((x) => x.idx),
        alreadyCovered,
      });
    }
  }

  return matches;
}

/**
 * Strip surrounding punctuation from an OCR word when suggesting a repeat-search term
 * (e.g. "Brockman," -> "Brockman", keeps leading "@" for "@gdb").
 */
export function normalizeOcrTermForPropagation(wordText: string): string {
  return wordText.trim().replace(/^[^\p{L}\p{N}@]+|[^\p{L}\p{N}]+$/gu, '');
}
