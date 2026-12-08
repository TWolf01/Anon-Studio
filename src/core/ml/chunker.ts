import type { RawDetection } from '../types';

export interface TextChunk {
  index: number;
  start: number; // global UTF-16 start offset
  end: number;   // global UTF-16 end offset
  text: string;
}

/**
 * Split long documents into overlapping chunks snapped cleanly to natural boundaries
 * so XLM-RoBERTa's 512-token limit is never exceeded and entities near boundaries
 * are seen in full context by at least one chunk.
 */
export function chunkText(
  text: string,
  maxChars = 1100,
  overlapChars = 220
): TextChunk[] {
  if (!text) return [];
  if (text.length <= maxChars) {
    return [{ index: 0, start: 0, end: text.length, text }];
  }

  const chunks: TextChunk[] = [];
  let start = 0;
  let index = 0;

  while (start < text.length) {
    let end = Math.min(text.length, start + maxChars);

    // Snap end back to a natural boundary if not at EOF
    if (end < text.length) {
      const windowStart = Math.max(start + Math.floor(maxChars * 0.55), start + 1);
      const slice = text.slice(windowStart, end);

      // Prefer double newline, then newline, then sentence end, then whitespace
      const breakCandidates = [
        slice.lastIndexOf('\n\n'),
        slice.lastIndexOf('\n'),
        Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? ')),
        slice.lastIndexOf(' '),
      ];

      for (const rel of breakCandidates) {
        if (rel > 0) {
          end = windowStart + rel + 1;
          break;
        }
      }
    }

    chunks.push({
      index: index++,
      start,
      end,
      text: text.slice(start, end),
    });

    if (end >= text.length) break;

    // Move start forward with overlap, snapped forward to whitespace so we don't start mid-word
    let nextStart = Math.max(start + 1, end - overlapChars);
    if (nextStart > start && nextStart < end) {
      const spaceAfter = text.indexOf(' ', nextStart);
      if (spaceAfter !== -1 && spaceAfter < end - 20) {
        nextStart = spaceAfter + 1;
      }
    }
    start = nextStart;
  }

  return chunks;
}

/**
 * Deduplicate detections collected across overlapping chunks.
 * Keeps higher-confidence or longer spans when overlapping.
 */
export function deduplicateChunkDetections(detections: RawDetection[]): RawDetection[] {
  if (detections.length <= 1) return detections;

  const sorted = detections.slice().sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    const lenDiff = b.end - b.start - (a.end - a.start);
    if (lenDiff !== 0) return lenDiff;
    return b.confidence - a.confidence;
  });

  const merged: RawDetection[] = [];
  for (const det of sorted) {
    const prev = merged[merged.length - 1];
    if (!prev) {
      merged.push(det);
      continue;
    }

    const overlaps = det.start < prev.end && prev.start < det.end;
    if (!overlaps) {
      merged.push(det);
      continue;
    }

    // Same or overlapping span: prefer longer span, or higher confidence if equal length
    const prevLen = prev.end - prev.start;
    const detLen = det.end - det.start;
    if (detLen > prevLen || (detLen === prevLen && det.confidence > prev.confidence)) {
      merged[merged.length - 1] = det;
    }
  }

  return merged;
}
