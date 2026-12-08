import type { Finding, PiiCategory, RawDetection } from './types';

const HIGH_PRECISION_RULE_CATEGORIES = new Set<PiiCategory>([
  'EMAIL',
  'IBAN',
  'DATE',
  'PHONE',
  'GENDER',
  'PRONOUN',
]);

function detectionPriority(d: RawDetection): number {
  if (d.source === 'manual') return 1000;
  if (d.source === 'rule' && HIGH_PRECISION_RULE_CATEGORIES.has(d.category)) return 500;
  if (
    d.source === 'rule' &&
    (d.detector === 'rule:credit-card' ||
      d.detector === 'rule:ssn' ||
      d.detector === 'rule:context-id')
  ) {
    return 500;
  }
  if (
    d.source === 'rule' &&
    (d.detector.startsWith('rule:json-key(') || d.detector.startsWith('rule:field-key('))
  ) {
    return 460;
  }
  if (
    d.source === 'rule' &&
    (d.detector === 'rule:org-suffix' ||
      d.detector === 'rule:org-institution' ||
      d.detector === 'rule:address-de' ||
      d.detector === 'rule:address-en' ||
      d.detector === 'rule:plz-city-de' ||
      d.detector === 'rule:name-salutation' ||
      d.detector === 'rule:name-byline')
  ) {
    return 420;
  }
  if (d.source === 'ml') return 350;
  return 250;
}

function spansOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

/**
 * Merge raw detections from rules, ML, and existing manual findings with deterministic precedence.
 */
export function mergeDetections(
  sourceText: string,
  assetId: string,
  rawDetections: RawDetection[],
  existingManualFindings: Finding[] = []
): Finding[] {
  // Sanitize bounds & trim stray whitespace on boundaries
  const cleaned: RawDetection[] = [];
  for (const d of rawDetections) {
    let start = Math.max(0, Math.min(sourceText.length, d.start));
    let end = Math.max(start, Math.min(sourceText.length, d.end));
    while (start < end && /\s/.test(sourceText[start])) start++;
    while (end > start && /\s/.test(sourceText[end - 1])) end--;
    if (end <= start) continue;
    cleaned.push({
      ...d,
      start,
      end,
      text: sourceText.slice(start, end),
    });
  }

  // Sort by priority desc, then span length desc, then confidence desc, then start asc
  cleaned.sort((a, b) => {
    const pDiff = detectionPriority(b) - detectionPriority(a);
    if (pDiff !== 0) return pDiff;
    const lenDiff = b.end - b.start - (a.end - a.start);
    if (lenDiff !== 0) return lenDiff;
    if (b.confidence !== a.confidence) return b.confidence - a.confidence;
    return a.start - b.start;
  });

  const accepted: Finding[] = existingManualFindings
    .filter((f) => f.location.start >= 0 && f.location.end <= sourceText.length)
    .map((f) => ({
      ...f,
      text: sourceText.slice(f.location.start, f.location.end),
    }));

  let idCounter = 1;
  for (const candidate of cleaned) {
    const overlapsExisting = accepted.some((existing) =>
      spansOverlap(candidate.start, candidate.end, existing.location.start, existing.location.end)
    );
    if (overlapsExisting) continue;

    accepted.push({
      id: `fnd_${idCounter++}_${candidate.start}_${candidate.end}`,
      assetId,
      category: candidate.category,
      text: candidate.text,
      location: {
        kind: 'text',
        start: candidate.start,
        end: candidate.end,
      },
      source: candidate.source,
      detector: candidate.detector,
      confidence: candidate.confidence,
      status: 'accepted',
      entityId: '',
    });
  }

  accepted.sort((a, b) => a.location.start - b.location.start);
  return accepted;
}
