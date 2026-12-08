export type StructuredFormat = 'plain' | 'json' | 'xml' | 'yaml' | 'csv';

export type ValueEscapeKind =
  | 'plain'
  | 'json-string'
  | 'xml-text'
  | 'xml-attr-double'
  | 'xml-attr-single'
  | 'yaml-plain'
  | 'yaml-double'
  | 'yaml-single'
  | 'csv-plain'
  | 'csv-quoted';

export interface StructuredValueSpan {
  /** Exact UTF-16 start offset of replaceable value content */
  rawStart: number;
  /** Exact UTF-16 end offset of replaceable value content */
  rawEnd: number;
  /** Outer bounds (e.g. including surrounding quotes) for forgiving manual selection clamping */
  outerStart: number;
  outerEnd: number;
  /** Decoded plain text value */
  decoded: string;
  /** Parent JSON key, XML tag/attr name, YAML key, or CSV column header */
  fieldName?: string;
  /** Human-readable path (e.g. $.patient.name, /record/name, row[1].email) */
  path: string;
  /** Maps decoded UTF-16 index (0..decoded.length) -> raw UTF-16 offset in source */
  decodedToRawOffset: number[];
  /** Escaping mode applied when writing replacements into this value span */
  escapeKind: ValueEscapeKind;
  /** Delimiter character for CSV cells (',', ';', or '\t') */
  delimiter?: string;
}

export interface ParsedStructuredDocument {
  format: StructuredFormat;
  valueSpans: StructuredValueSpan[];
  /** Human-readable protection badge label (e.g. "JSON · Keys Protected") */
  badgeLabel?: string;
  /** Message shown if user tries to manually tag a protected key/tag/header */
  protectedNotice?: string;
  /** For CSV: detected delimiter and column count */
  csvMeta?: { delimiter: string; columnCount: number };
}
