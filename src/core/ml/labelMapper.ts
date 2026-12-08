import type { PiiCategory, RawDetection } from '../types';

export interface RawTokenPrediction {
  entity: string;
  score: number;
  index: number;
  word: string;
  start?: number | null;
  end?: number | null;
}

interface InternalSpan {
  rawTag: string;
  category: PiiCategory;
  start: number;
  end: number;
  scoreSum: number;
  tokenCount: number;
}

const GENDERED_TITLES_RE = /^(?:Mr\.?|Mrs\.?|Ms\.?|Miss|Mx\.?|Herrn?|Frau|Fräulein)$/i;

const NON_SURNAME_CAPITALIZED = new Set([
  'In',
  'On',
  'At',
  'To',
  'For',
  'From',
  'With',
  'By',
  'Of',
  'And',
  'Or',
  'But',
  'The',
  'A',
  'An',
  'This',
  'That',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
  'Montag',
  'Dienstag',
  'Mittwoch',
  'Donnerstag',
  'Freitag',
  'Samstag',
  'Sonntag',
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
  'Januar',
  'Februar',
  'März',
  'Mai',
  'Juni',
  'Juli',
  'Oktober',
  'Dezember',
  'GmbH',
  'AG',
  'Inc',
  'Ltd',
  'LLC',
  'Corp',
  'Dr',
  'Prof',
  'Herr',
  'Frau',
  'Mr',
  'Mrs',
  'Ms',
  'University',
  'Hospital',
  'Klinikum',
  'Institut',
  'Institute',
  'Ministry',
  'Bank',
  'Street',
  'Straße',
]);

/**
 * Map multilang-pii-ner-ONNX labels (after stripping B-/I-) to our PiiCategory.
 */
export function mapModelTagToCategory(rawTag: string): PiiCategory | null {
  const clean = rawTag.replace(/^[BI]-/, '').toUpperCase();
  switch (clean) {
    case 'GIVENNAME':
    case 'SURNAME':
    case 'PER':
    case 'PERSON':
      return 'PERSON';
    case 'ORG':
    case 'ORGANIZATION':
      return 'ORGANIZATION';
    case 'CITY':
    case 'STREET':
    case 'BUILDINGNUM':
    case 'ZIPCODE':
    case 'LOC':
    case 'LOCATION':
      return 'LOCATION';
    case 'DATE':
    case 'DATEOFBIRTH':
      return 'DATE';
    case 'GENDER':
    case 'SEX':
    case 'TITLE':
      return 'GENDER';
    case 'EMAIL':
      return 'EMAIL';
    case 'TELEPHONENUM':
    case 'PHONE':
      return 'PHONE';
    case 'IBAN':
      return 'IBAN';
    case 'CREDITCARDNUMBER':
    case 'DRIVERLICENSENUM':
    case 'IDCARDNUM':
    case 'PASSPORTNUM':
    case 'SOCIALNUM':
    case 'TAXNUM':
    case 'ACCOUNTNUM':
      return 'ID_NUMBER';
    default:
      return null;
  }
}

function stripSentencePiecePrefix(word: string): string {
  return word.replace(/^▁+/, '').replace(/^##/, '');
}

function findPieceInChunk(
  chunkText: string,
  piece: string,
  fromIndex: number,
  requireWordStart: boolean
): number {
  const isWordStart = (idx: number) =>
    idx === 0 || !/[\p{L}\p{N}]/u.test(chunkText[idx - 1]);

  let pos = chunkText.indexOf(piece, fromIndex);
  while (pos !== -1) {
    if (!requireWordStart || isWordStart(pos)) return pos;
    pos = chunkText.indexOf(piece, pos + 1);
  }

  // Case-insensitive fallback near cursor
  const lowerChunk = chunkText.toLowerCase();
  const lowerPiece = piece.toLowerCase();
  pos = lowerChunk.indexOf(lowerPiece, Math.max(0, fromIndex - 16));
  while (pos !== -1) {
    if (!requireWordStart || isWordStart(pos)) return pos;
    pos = lowerChunk.indexOf(lowerPiece, pos + 1);
  }

  return -1;
}

/**
 * Align raw token classification outputs back to exact UTF-16 character offsets in `chunkText`,
 * group BIO spans, merge adjacent compatible entities (e.g. GIVENNAME + SURNAME -> PERSON,
 * STREET + BUILDINGNUM -> LOCATION), and project offsets by `globalOffset`.
 */
export function mapTokenPredictionsToDetections(
  chunkText: string,
  globalOffset: number,
  predictions: RawTokenPrediction[],
  detectorName: string,
  minConfidence = 0.52
): RawDetection[] {
  if (!predictions || predictions.length === 0) return [];

  // Sort by token index to preserve document order
  const sorted = predictions.slice().sort((a, b) => a.index - b.index);

  // Align each token to [start, end] within chunkText
  const aligned: Array<{
    prefix: 'B' | 'I';
    rawTag: string;
    category: PiiCategory;
    start: number;
    end: number;
    score: number;
    tokenIndex: number;
  }> = [];

  let searchCursor = 0;

  for (const pred of sorted) {
    if (!pred.entity || pred.entity === 'O') continue;
    const category = mapModelTagToCategory(pred.entity);
    if (!category) continue;
    if (pred.score < minConfidence * 0.7) continue;

    const prefix: 'B' | 'I' = pred.entity.startsWith('I-') ? 'I' : 'B';
    const rawTag = pred.entity.replace(/^[BI]-/, '').toUpperCase();

    let start: number;
    let end: number;

    if (
      typeof pred.start === 'number' &&
      typeof pred.end === 'number' &&
      pred.start >= 0 &&
      pred.end > pred.start &&
      pred.end <= chunkText.length
    ) {
      start = pred.start;
      end = pred.end;
      searchCursor = Math.max(searchCursor, end);
    } else {
      const rawWord = pred.word || '';
      const startsNewWord = rawWord.startsWith('▁');
      const piece = stripSentencePiecePrefix(rawWord);
      if (!piece) continue;
      // Require word-start boundary when SentencePiece emitted a leading ▁ marker
      // (or for single-letter tokens) so "▁s" from "s.mayer@apex.de" never matches
      // the trailing "s" inside an earlier word like "Lukas".
      const requireBoundary = startsNewWord || (piece.length === 1 && /[\p{L}\p{N}]/u.test(piece));
      const foundAt = findPieceInChunk(chunkText, piece, searchCursor, requireBoundary);
      if (foundAt === -1) continue;
      start = foundAt;
      end = foundAt + piece.length;
      searchCursor = end;
    }

    aligned.push({
      prefix,
      rawTag,
      category,
      start,
      end,
      score: pred.score,
      tokenIndex: pred.index,
    });
  }

  // Group contiguous tokens into spans
  const spans: InternalSpan[] = [];
  for (const tok of aligned) {
    const prev = spans[spans.length - 1];
    const gap = prev ? chunkText.slice(prev.end, tok.start) : '';

    const canMergeSameEntity =
      prev &&
      prev.category === tok.category &&
      // Either direct continuation (subword / punctuation / single space between B-GIVENNAME and B-SURNAME)
      ((tok.prefix === 'I' && gap.length <= 2 && /^[\s'-]*$/.test(gap)) ||
        (prev.rawTag === tok.rawTag && gap.length === 0) ||
        (prev.category === 'PERSON' &&
          /^[ \t-]{0,2}$/.test(gap) &&
          (prev.rawTag === 'GIVENNAME' || prev.rawTag === 'SURNAME') &&
          (tok.rawTag === 'GIVENNAME' || tok.rawTag === 'SURNAME')) ||
        (prev.category === 'LOCATION' &&
          /^[ ,\t-]{0,2}$/.test(gap) &&
          ((prev.rawTag === 'STREET' && tok.rawTag === 'BUILDINGNUM') ||
            (prev.rawTag === 'BUILDINGNUM' && tok.rawTag === 'STREET') ||
            (prev.rawTag === 'ZIPCODE' && tok.rawTag === 'CITY'))));

    if (canMergeSameEntity && prev) {
      prev.end = Math.max(prev.end, tok.end);
      prev.rawTag = tok.rawTag;
      prev.scoreSum += tok.score;
      prev.tokenCount += 1;
    } else {
      spans.push({
        rawTag: tok.rawTag,
        category: tok.category,
        start: tok.start,
        end: tok.end,
        scoreSum: tok.score,
        tokenCount: 1,
      });
    }
  }

  const detections: RawDetection[] = [];
  for (let i = 0; i < spans.length; i++) {
    const span = spans[i];
    const avgScore = span.scoreSum / span.tokenCount;
    if (avgScore < minConfidence) continue;

    // Expand to full word boundary if subword clipped mid-word (e.g. "Mü" + "ller")
    let s = span.start;
    let e = span.end;
    while (s > 0 && /[\p{L}\p{N}]/u.test(chunkText[s - 1]) && /[\p{L}\p{N}]/u.test(chunkText[s])) {
      s--;
    }
    while (
      e < chunkText.length &&
      /[\p{L}\p{N}]/u.test(chunkText[e]) &&
      /[\p{L}\p{N}]/u.test(chunkText[e - 1])
    ) {
      e++;
    }

    // Trim trailing/leading punctuation (keep trailing dot for salutations like "Mr.")
    while (s < e && /^[\s,;:'"()[\]]$/.test(chunkText[s])) s++;
    while (e > s && /^[\s,;:'"()[\]]$/.test(chunkText[e - 1])) e--;
    if (span.category !== 'GENDER' && e > s && chunkText[e - 1] === '.') {
      e--;
    }

    if (e - s < 2) continue;

    const extracted = chunkText.slice(s, e);

    // Do not misclassify gender-neutral academic titles (e.g. "Dr.", "Prof.") as GENDER
    if (span.rawTag === 'TITLE' && !GENDERED_TITLES_RE.test(extracted)) {
      continue;
    }

    // Reject malformed ML EMAIL fragments that don't actually contain '@'
    if (span.category === 'EMAIL' && !extracted.includes('@')) {
      continue;
    }

    // Reject standalone lowercase common PII field-label nouns misclassified as PERSON
    if (
      span.category === 'PERSON' &&
      /^(?:number|phone|email|mail|name|address|street|city|date|birth|account|card|code|id|password|nummer|telefon|adresse|datum|geburtsdatum|konto)$/.test(
        extracted
      )
    ) {
      continue;
    }

    // If a high-confidence single-word GIVENNAME (e.g. "Priya") is immediately followed by
    // a single space and a capitalized surname not already tagged as another entity (e.g. "Nair"),
    // extend the PERSON span to include the surname so international surnames aren't leaked.
    if (
      span.category === 'PERSON' &&
      span.rawTag === 'GIVENNAME' &&
      avgScore >= 0.75 &&
      !/\s/.test(extracted)
    ) {
      const nextSpanStart = i + 1 < spans.length ? spans[i + 1].start : chunkText.length;
      const tailMatch = /^[ ](\p{Lu}\p{Ll}[\p{L}'-]{1,24})(?=$|[\s,.;:!?()[\]"'])/u.exec(
        chunkText.slice(e)
      );
      if (tailMatch) {
        const candidateWord = tailMatch[1];
        const extendedEnd = e + 1 + candidateWord.length;
        if (extendedEnd <= nextSpanStart && !NON_SURNAME_CAPITALIZED.has(candidateWord)) {
          e = extendedEnd;
        }
      }
    }

    detections.push({
      category: span.category,
      text: chunkText.slice(s, e),
      start: globalOffset + s,
      end: globalOffset + e,
      source: 'ml',
      detector: detectorName,
      confidence: Number(avgScore.toFixed(3)),
    });
  }

  return detections;
}
