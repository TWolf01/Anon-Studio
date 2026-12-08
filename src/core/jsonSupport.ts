import type { PiiCategory, RawDetection } from './types';

export interface JsonStringValueSpan {
  /** Exact UTF-16 start offset of the inner content (just after opening quote) */
  rawStart: number;
  /** Exact UTF-16 end offset of the inner content (just before closing quote) */
  rawEnd: number;
  /** Exact UTF-16 start offset of the opening quote `"` */
  quoteStart: number;
  /** Exact UTF-16 end offset after the closing quote `"` */
  quoteEnd: number;
  /** Decoded JS string value */
  decoded: string;
  /** Immediate object key name, if this string is an object property value */
  keyName?: string;
  /** Human-readable JSON path, e.g. $.user.email */
  path: string;
  /**
   * Maps each UTF-16 index `i` in `decoded` (0..decoded.length) to its UTF-16 offset
   * in the original JSON source (relative to 0). Length = decoded.length + 1.
   */
  decodedToRawOffset: number[];
}

export interface ParsedJsonStructure {
  isValidJson: boolean;
  valueSpans: JsonStringValueSpan[];
}

/**
 * Decode a JSON string literal (including quotes) while building an exact UTF-16
 * index map from decoded characters back to raw source offsets.
 */
function decodeJsonStringWithMap(
  source: string,
  quoteStart: number,
  quoteEnd: number
): { decoded: string; decodedToRawOffset: number[] } {
  const rawStart = quoteStart + 1;
  const rawEnd = quoteEnd - 1;
  let decoded = '';
  const map: number[] = [];

  let i = rawStart;
  while (i < rawEnd) {
    const ch = source[i];
    if (ch === '\\' && i + 1 < rawEnd) {
      const escStart = i;
      const next = source[i + 1];
      let emitted = next;
      let step = 2;
      switch (next) {
        case '"':
          emitted = '"';
          break;
        case '\\':
          emitted = '\\';
          break;
        case '/':
          emitted = '/';
          break;
        case 'b':
          emitted = '\b';
          break;
        case 'f':
          emitted = '\f';
          break;
        case 'n':
          emitted = '\n';
          break;
        case 'r':
          emitted = '\r';
          break;
        case 't':
          emitted = '\t';
          break;
        case 'u': {
          const hex = source.slice(i + 2, i + 6);
          if (/^[0-9a-fA-F]{4}$/.test(hex)) {
            emitted = String.fromCharCode(parseInt(hex, 16));
            step = 6;
          }
          break;
        }
      }
      map.push(escStart);
      decoded += emitted;
      i += step;
    } else {
      map.push(i);
      decoded += ch;
      i += 1;
    }
  }
  map.push(rawEnd);

  return { decoded, decodedToRawOffset: map };
}

/**
 * Check whether text is valid JSON (an object or array) and extract every string VALUE span
 * with exact UTF-16 offsets, strictly excluding all object property KEYS.
 */
export function parseJsonValueSpans(source: string): ParsedJsonStructure {
  const trimmed = source.trim();
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) {
    return { isValidJson: false, valueSpans: [] };
  }

  // Fast validity gate using native JSON.parse
  try {
    JSON.parse(source);
  } catch {
    return { isValidJson: false, valueSpans: [] };
  }

  const valueSpans: JsonStringValueSpan[] = [];
  const len = source.length;
  let i = 0;

  type ContainerFrame =
    | { kind: 'object'; expectKey: boolean; currentKey?: string }
    | { kind: 'array'; index: number };

  const stack: ContainerFrame[] = [];

  const buildPath = (): string => {
    let p = '$';
    for (const frame of stack) {
      if (frame.kind === 'object' && frame.currentKey !== undefined) {
        p += /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(frame.currentKey)
          ? `.${frame.currentKey}`
          : `[${JSON.stringify(frame.currentKey)}]`;
      } else if (frame.kind === 'array') {
        p += `[${frame.index}]`;
      }
    }
    return p;
  };

  const skipWs = () => {
    while (i < len && (source[i] === ' ' || source[i] === '\t' || source[i] === '\n' || source[i] === '\r')) {
      i++;
    }
  };

  while (i < len) {
    skipWs();
    if (i >= len) break;

    const ch = source[i];
    const top = stack[stack.length - 1];

    if (ch === '{') {
      stack.push({ kind: 'object', expectKey: true });
      i++;
      continue;
    }

    if (ch === '}') {
      stack.pop();
      const parent = stack[stack.length - 1];
      if (parent?.kind === 'object') {
        parent.expectKey = false;
        parent.currentKey = undefined;
      } else if (parent?.kind === 'array') {
        parent.index += 1;
      }
      i++;
      continue;
    }

    if (ch === '[') {
      stack.push({ kind: 'array', index: 0 });
      i++;
      continue;
    }

    if (ch === ']') {
      stack.pop();
      const parent = stack[stack.length - 1];
      if (parent?.kind === 'object') {
        parent.expectKey = false;
        parent.currentKey = undefined;
      } else if (parent?.kind === 'array') {
        parent.index += 1;
      }
      i++;
      continue;
    }

    if (ch === ':') {
      if (top?.kind === 'object') {
        top.expectKey = false;
      }
      i++;
      continue;
    }

    if (ch === ',') {
      if (top?.kind === 'object') {
        top.expectKey = true;
        top.currentKey = undefined;
      }
      i++;
      continue;
    }

    if (ch === '"') {
      const quoteStart = i;
      i++; // skip opening quote
      while (i < len) {
        if (source[i] === '\\') {
          i += 2;
        } else if (source[i] === '"') {
          i++; // include closing quote
          break;
        } else {
          i++;
        }
      }
      const quoteEnd = i;

      // Determine if this string is an object key (followed by ':') or a value
      const saveIdx = i;
      skipWs();
      const isObjectKey = top?.kind === 'object' && top.expectKey && source[i] === ':';
      i = saveIdx;

      const { decoded, decodedToRawOffset } = decodeJsonStringWithMap(
        source,
        quoteStart,
        quoteEnd
      );

      if (isObjectKey && top?.kind === 'object') {
        top.currentKey = decoded;
      } else {
        const keyName = top?.kind === 'object' ? top.currentKey : undefined;
        const path = buildPath();
        valueSpans.push({
          rawStart: quoteStart + 1,
          rawEnd: quoteEnd - 1,
          quoteStart,
          quoteEnd,
          decoded,
          keyName,
          path,
          decodedToRawOffset,
        });
        if (top?.kind === 'array') {
          top.index += 1;
        }
      }
      continue;
    }

    // Primitive literal (number, true, false, null) — advance to next delimiter
    while (
      i < len &&
      source[i] !== ',' &&
      source[i] !== '}' &&
      source[i] !== ']' &&
      source[i] !== ' ' &&
      source[i] !== '\t' &&
      source[i] !== '\n' &&
      source[i] !== '\r'
    ) {
      i++;
    }
    if (top?.kind === 'array') {
      top.index += 1;
    }
  }

  return { isValidJson: true, valueSpans };
}

/**
 * Check if a raw character span [start, end] lies completely inside a single JSON string value.
 * If it partially overlaps quotes/whitespace around a single value, returns the clamped inner range;
 * if it targets a key or spans across multiple tokens, returns null.
 */
export function clampSpanToJsonValue(
  start: number,
  end: number,
  valueSpans: JsonStringValueSpan[]
): { start: number; end: number } | null {
  for (const vs of valueSpans) {
    // Allow user selection that slightly includes the surrounding quotes of this single value
    if (start >= vs.quoteStart && end <= vs.quoteEnd) {
      const clampedStart = Math.max(start, vs.rawStart);
      const clampedEnd = Math.min(end, vs.rawEnd);
      if (clampedEnd > clampedStart) {
        return { start: clampedStart, end: clampedEnd };
      }
    }
  }
  return null;
}

/**
 * Filter/project raw detections so only spans inside JSON string values survive (never keys).
 */
export function filterDetectionsToJsonValues(
  detections: RawDetection[],
  valueSpans: JsonStringValueSpan[]
): RawDetection[] {
  const out: RawDetection[] = [];
  for (const d of detections) {
    const clamped = clampSpanToJsonValue(d.start, d.end, valueSpans);
    if (!clamped) continue;
    out.push({
      ...d,
      start: clamped.start,
      end: clamped.end,
    });
  }
  return out;
}

/**
 * Escape a plain-text replacement string so it is 100% safe inside a JSON string literal.
 */
export function escapeForJsonStringContent(replacement: string): string {
  return JSON.stringify(replacement).slice(1, -1);
}

/**
 * Pack all non-empty JSON string values into a single newline-delimited text buffer
 * for fast single-pass ML NER inference (so ML NEVER sees JSON keys or syntax),
 * along with a mapper that projects ML detections back to exact raw JSON UTF-16 offsets.
 */
export function packJsonValuesForScanning(valueSpans: JsonStringValueSpan[]): {
  packedText: string;
  projectDetection: (d: RawDetection, rawSource: string) => RawDetection | null;
} {
  interface PackedSegment {
    packedStart: number;
    packedEnd: number;
    span: JsonStringValueSpan;
  }

  const segments: PackedSegment[] = [];
  const parts: string[] = [];
  let cursor = 0;

  for (const span of valueSpans) {
    if (!span.decoded.trim()) continue;
    // Normalize internal newlines inside a single value to spaces for clean line isolation
    // (1-to-1 UTF-16 length preserved!)
    const normalized = span.decoded.replace(/[\r\n]/g, ' ');
    const packedStart = cursor;
    const packedEnd = cursor + normalized.length;
    segments.push({ packedStart, packedEnd, span });
    parts.push(normalized);
    cursor = packedEnd + 2; // "\n\n" separator isolates values cleanly
  }

  const packedText = parts.join('\n\n');

  const projectDetection = (d: RawDetection, rawSource: string): RawDetection | null => {
    for (const seg of segments) {
      if (d.start >= seg.packedStart && d.end <= seg.packedEnd) {
        const relStart = d.start - seg.packedStart;
        const relEnd = d.end - seg.packedStart;
        const rawStart = seg.span.decodedToRawOffset[relStart];
        const rawEnd = seg.span.decodedToRawOffset[relEnd];
        if (
          rawStart !== undefined &&
          rawEnd !== undefined &&
          rawEnd > rawStart &&
          rawStart >= seg.span.rawStart &&
          rawEnd <= seg.span.rawEnd
        ) {
          return {
            ...d,
            start: rawStart,
            end: rawEnd,
            text: rawSource.slice(rawStart, rawEnd),
          };
        }
      }
    }
    return null;
  };

  return { packedText, projectDetection };
}

const KEY_HINT_PATTERNS: Array<{ re: RegExp; category: PiiCategory }> = [
  {
    re: /^(?:first_?name|last_?name|full_?name|given_?name|sur_?name|family_?name|person_?name|patient_?name|client_?name|customer_?name|user_?name|contact_?name|author|vorname|nachname|name)$/i,
    category: 'PERSON',
  },
  {
    re: /^(?:e_?mail|email_?address|mail)$/i,
    category: 'EMAIL',
  },
  {
    re: /^(?:phone|phone_?number|tel|telephone|mobile|cell|telefon|telefonnummer|handy)$/i,
    category: 'PHONE',
  },
  {
    re: /^(?:iban|bank_?account|account_?iban)$/i,
    category: 'IBAN',
  },
  {
    re: /^(?:dob|date_?of_?birth|birth_?date|birthday|geburtsdatum|intake_?date|created_?date|appointment_?date)$/i,
    category: 'DATE',
  },
  {
    re: /^(?:gender|sex|salutation|honorific|geschlecht|anrede)$/i,
    category: 'GENDER',
  },
  {
    re: /^(?:company|organization|organisation|employer|clinic|hospital|institution|firma|arbeitgeber)$/i,
    category: 'ORGANIZATION',
  },
  {
    re: /^(?:address|street|street_?address|city|town|postal_?code|zip|zip_?code|location|ort|stadt|strasse|straße|anschrift|plz)$/i,
    category: 'LOCATION',
  },
  {
    re: /^(?:ssn|social_?security|tax_?id|steuer_?id|passport|passport_?number|id_?number|national_?id|patient_?id|case_?id|driver_?license|ausweisnummer)$/i,
    category: 'ID_NUMBER',
  },
];

const IGNORED_PLACEHOLDER_VALUES = new Set([
  '',
  'n/a',
  'na',
  'none',
  'null',
  'unknown',
  'undefined',
  '-',
  '—',
]);

/**
 * Emit high-signal detections for short structured JSON fields whose parent key
 * explicitly identifies the value as PII (e.g. `"firstName": "Klara"`, `"gender": "F"`, `"company": "AetherWorks"`).
 * Skips long prose values (> 90 chars) so inline rule/ML detectors handle sentences inside `"notes"`/`"summary"` fields.
 */
export function detectJsonKeyHintedPii(
  rawSource: string,
  valueSpans: JsonStringValueSpan[]
): RawDetection[] {
  const detections: RawDetection[] = [];

  for (const span of valueSpans) {
    if (!span.keyName) continue;
    const trimmed = span.decoded.trim();
    if (!trimmed || trimmed.length > 90) continue;
    if (IGNORED_PLACEHOLDER_VALUES.has(trimmed.toLowerCase())) continue;

    // Skip URLs or ISO timestamps for non-DATE/EMAIL keys
    const match = KEY_HINT_PATTERNS.find((p) => p.re.test(span.keyName!));
    if (!match) continue;

    // For generic `name` key, only tag if value looks like a human name (not a product/event/filename with slashes/digits)
    if (/^name$/i.test(span.keyName) && (/[0-9/\\_]/.test(trimmed) || trimmed.length > 50)) {
      continue;
    }

    // For `DATE` key hints, skip full ISO timestamps with time component unless dateRules already catches the YYYY-MM-DD portion
    if (match.category === 'DATE' && /^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
      continue;
    }

    detections.push({
      category: match.category,
      text: rawSource.slice(span.rawStart, span.rawEnd),
      start: span.rawStart,
      end: span.rawEnd,
      source: 'rule',
      detector: `rule:json-key(${span.keyName})`,
      confidence: 0.91,
    });
  }

  return detections;
}
