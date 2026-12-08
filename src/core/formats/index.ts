import { parseJsonValueSpans } from '../jsonSupport';
import type { RawDetection } from '../types';
import { parseCsvValueSpans, validateCsvConsistentColumns } from './csvFormat';
import { detectFieldHintedPii } from './keyHints';
import type { ParsedStructuredDocument, StructuredValueSpan } from './types';
import { parseXmlValueSpans, validateXmlWellFormed } from './xmlFormat';
import { parseYamlValueSpans } from './yamlFormat';

export * from './types';
export { detectFieldHintedPii } from './keyHints';

/**
 * Auto-detect structured format (JSON, XML, CSV, YAML) and extract replaceable value spans,
 * strictly protecting all keys, tags, attribute names, and column headers.
 */
export function parseStructuredDocument(
  source: string,
  filenameHint?: string
): ParsedStructuredDocument {
  // 1. JSON (exact JSON.parse gate)
  const jsonParsed = parseJsonValueSpans(source);
  if (jsonParsed.isValidJson) {
    return {
      format: 'json',
      valueSpans: jsonParsed.valueSpans.map((vs) => ({
        rawStart: vs.rawStart,
        rawEnd: vs.rawEnd,
        outerStart: vs.quoteStart,
        outerEnd: vs.quoteEnd,
        decoded: vs.decoded,
        fieldName: vs.keyName,
        path: vs.path,
        decodedToRawOffset: vs.decodedToRawOffset,
        escapeKind: 'json-string',
      })),
      badgeLabel: 'JSON · Keys Protected',
      protectedNotice:
        'JSON keys and syntax are protected — select text inside a JSON string value.',
    };
  }

  // 2. XML (strict balanced tag & root check)
  const xmlParsed = parseXmlValueSpans(source);
  if (xmlParsed) {
    return xmlParsed;
  }

  // 3. Honor explicit filename extension priority between CSV and YAML
  const lowerName = (filenameHint || '').toLowerCase();
  if (lowerName.endsWith('.csv') || lowerName.endsWith('.tsv')) {
    const csvParsed = parseCsvValueSpans(source, filenameHint);
    if (csvParsed) return csvParsed;
  }
  if (lowerName.endsWith('.yaml') || lowerName.endsWith('.yml')) {
    const yamlParsed = parseYamlValueSpans(source, filenameHint);
    if (yamlParsed) return yamlParsed;
  }

  // 4. Auto-detect YAML (strict syntax gate)
  const yamlParsed = parseYamlValueSpans(source, filenameHint);
  if (yamlParsed) {
    return yamlParsed;
  }

  // 5. Auto-detect CSV (strict multi-row header + consistent column count gate)
  const csvParsed = parseCsvValueSpans(source, filenameHint);
  if (csvParsed) {
    return csvParsed;
  }

  return {
    format: 'plain',
    valueSpans: [],
  };
}

/**
 * Clamp a manual selection [start, end] to a single structured value span,
 * or return null if the selection targets a protected key, tag, or header.
 */
export function clampSpanToStructuredValue(
  start: number,
  end: number,
  valueSpans: StructuredValueSpan[]
): { start: number; end: number } | null {
  for (const vs of valueSpans) {
    if (start >= vs.outerStart && end <= vs.outerEnd) {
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
 * Find the enclosing structured value span for a given raw finding range.
 */
export function findEnclosingValueSpan(
  start: number,
  end: number,
  valueSpans: StructuredValueSpan[]
): StructuredValueSpan | undefined {
  for (const vs of valueSpans) {
    if (start >= vs.rawStart && end <= vs.rawEnd) {
      return vs;
    }
  }
  return undefined;
}

/**
 * Pack all non-empty structured values into a single newline-delimited buffer for
 * fast single-pass Rule + ML scanning (keys/tags/headers are completely excluded).
 */
export function packStructuredValuesForScanning(valueSpans: StructuredValueSpan[]): {
  packedText: string;
  projectDetection: (d: RawDetection, rawSource: string) => RawDetection | null;
} {
  interface PackedSegment {
    packedStart: number;
    packedEnd: number;
    span: StructuredValueSpan;
  }

  const segments: PackedSegment[] = [];
  const parts: string[] = [];
  let cursor = 0;

  const NUMERIC_PII_FIELD_RE =
    /(?:phone|tel|mobile|handy|zip|plz|postal|ssn|tax|steuer|passport|iban|account|card|building|house|hausnummer|patient_?id|case_?id|national_?id|id_?num|ausweis)/i;

  for (const span of valueSpans) {
    const trimmed = span.decoded.trim();
    if (!trimmed) continue;
    // Skip short pure numeric literals (e.g. record_id=1002, version="1.0") from ML NER
    // unless their field name explicitly indicates a numeric PII field.
    if (
      /^[+-]?\d+(?:[.,]\d+)?$/.test(trimmed) &&
      trimmed.length <= 6 &&
      !(span.fieldName && NUMERIC_PII_FIELD_RE.test(span.fieldName))
    ) {
      continue;
    }
    const normalized = span.decoded.replace(/[\r\n]/g, ' ');
    const packedStart = cursor;
    const packedEnd = cursor + normalized.length;
    segments.push({ packedStart, packedEnd, span });
    parts.push(normalized);
    cursor = packedEnd + 2; // "\n\n" isolates sibling values cleanly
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

function escapeXmlCommon(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function needsYamlPlainQuoting(s: string): boolean {
  if (!s) return false;
  if (/^[\s[\]{}*&!%@`'"|>?-]/.test(s)) return true;
  if (/:\s|:$|\s#|[\r\n]/.test(s)) return true;
  return false;
}

/**
 * Format-safely escape a replacement string before splicing it into a structured document.
 */
export function escapeStructuredReplacement(
  replacement: string,
  span: StructuredValueSpan | undefined,
  isFullSpanReplacement: boolean
): string {
  if (!span) return replacement;

  switch (span.escapeKind) {
    case 'plain':
      return replacement;
    case 'json-string':
    case 'yaml-double':
      return JSON.stringify(replacement).slice(1, -1);
    case 'yaml-single':
      return replacement.replace(/'/g, "''");
    case 'yaml-plain': {
      if (isFullSpanReplacement) {
        if (replacement === '') return '""';
        if (needsYamlPlainQuoting(replacement)) {
          return JSON.stringify(replacement);
        }
        return replacement;
      }
      // Substring inside a plain YAML scalar: avoid breaking YAML syntax
      return replacement.replace(/[\r\n]+/g, ' ').replace(/:\s/g, ' - ').replace(/\s#/g, ' ');
    }
    case 'xml-text':
      return escapeXmlCommon(replacement);
    case 'xml-attr-double':
      return escapeXmlCommon(replacement).replace(/"/g, '&quot;');
    case 'xml-attr-single':
      return escapeXmlCommon(replacement).replace(/'/g, '&apos;');
    case 'csv-quoted':
      return replacement.replace(/"/g, '""');
    case 'csv-plain': {
      const delim = span.delimiter || ',';
      const hasSpecial =
        replacement.includes(delim) ||
        replacement.includes('"') ||
        replacement.includes('\n') ||
        replacement.includes('\r');
      if (!hasSpecial) return replacement;
      if (isFullSpanReplacement) {
        return `"${replacement.replace(/"/g, '""')}"`;
      }
      // Substring inside an unquoted cell: keep column count intact
      return replacement
        .split(delim)
        .join(' ')
        .replace(/["\r\n]+/g, ' ');
    }
  }
}

/**
 * Verify that the rendered anonymized output remains structurally valid in its format.
 */
export function validateStructuredOutput(
  outputText: string,
  doc: ParsedStructuredDocument
): boolean {
  switch (doc.format) {
    case 'plain':
      return true;
    case 'json':
      try {
        JSON.parse(outputText);
        return true;
      } catch {
        return false;
      }
    case 'xml':
      return validateXmlWellFormed(outputText);
    case 'yaml':
      return parseYamlValueSpans(outputText, 'out.yaml') !== null;
    case 'csv':
      return doc.csvMeta
        ? validateCsvConsistentColumns(
            outputText,
            doc.csvMeta.delimiter,
            doc.csvMeta.columnCount
          )
        : false;
  }
}

export function detectStructuredFieldHints(
  source: string,
  doc: ParsedStructuredDocument
): RawDetection[] {
  if (doc.format === 'plain') return [];
  return detectFieldHintedPii(source, doc.valueSpans);
}
