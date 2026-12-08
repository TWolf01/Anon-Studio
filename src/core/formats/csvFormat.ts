import type { ParsedStructuredDocument, StructuredValueSpan } from './types';

interface CsvCell {
  rawStart: number;
  rawEnd: number;
  outerStart: number;
  outerEnd: number;
  quoted: boolean;
  decoded: string;
  decodedToRawOffset: number[];
}

function parseCsvRows(source: string, delimiter: string): CsvCell[][] | null {
  const rows: CsvCell[][] = [];
  let currentRow: CsvCell[] = [];
  const len = source.length;
  let i = 0;

  while (i <= len) {
    if (i === len) {
      if (currentRow.length > 0) {
        rows.push(currentRow);
      }
      break;
    }

    // Skip trailing blank line at EOF
    if (currentRow.length === 0 && (source[i] === '\n' || source[i] === '\r')) {
      if (source[i] === '\r' && source[i + 1] === '\n') i += 2;
      else i += 1;
      continue;
    }

    const outerStart = i;
    if (source[i] === '"') {
      // RFC 4180 quoted field
      i++; // skip opening quote
      const rawStart = i;
      let decoded = '';
      const map: number[] = [];
      let closed = false;

      while (i < len) {
        if (source[i] === '"') {
          if (i + 1 < len && source[i + 1] === '"') {
            map.push(i);
            decoded += '"';
            i += 2;
            continue;
          }
          closed = true;
          break;
        }
        map.push(i);
        decoded += source[i];
        i++;
      }

      if (!closed) return null; // unclosed quote -> not valid CSV
      const rawEnd = i;
      map.push(rawEnd);
      i++; // skip closing quote
      const outerEnd = i;

      // After closing quote, only optional spaces then delimiter / newline / EOF allowed
      while (i < len && source[i] === ' ') i++;
      if (i < len && source[i] !== delimiter && source[i] !== '\n' && source[i] !== '\r') {
        return null;
      }

      currentRow.push({
        rawStart,
        rawEnd,
        outerStart,
        outerEnd,
        quoted: true,
        decoded,
        decodedToRawOffset: map,
      });
    } else {
      // Unquoted field
      const rawStart = i;
      const map: number[] = [];
      let decoded = '';
      while (i < len && source[i] !== delimiter && source[i] !== '\n' && source[i] !== '\r') {
        map.push(i);
        decoded += source[i];
        i++;
      }
      const rawEnd = i;
      map.push(rawEnd);

      currentRow.push({
        rawStart,
        rawEnd,
        outerStart: rawStart,
        outerEnd: rawEnd,
        quoted: false,
        decoded,
        decodedToRawOffset: map,
      });
    }

    if (i < len && source[i] === delimiter) {
      i++;
      // If delimiter is immediately followed by newline or EOF, emit trailing empty cell
      if (i === len || source[i] === '\n' || source[i] === '\r') {
        currentRow.push({
          rawStart: i,
          rawEnd: i,
          outerStart: i,
          outerEnd: i,
          quoted: false,
          decoded: '',
          decodedToRawOffset: [i],
        });
      }
      continue;
    }

    // End of row
    rows.push(currentRow);
    currentRow = [];
    if (i < len) {
      if (source[i] === '\r' && source[i + 1] === '\n') i += 2;
      else if (source[i] === '\n' || source[i] === '\r') i += 1;
    }
  }

  return rows;
}

function looksLikeHeaderRow(cells: CsvCell[]): boolean {
  if (cells.length < 2) return false;
  let validHeaders = 0;
  for (const c of cells) {
    const t = c.decoded.trim();
    if (!t || t.length > 42) return false;
    // Headers shouldn't look like sentences ending in '.' or containing emails
    if (t.includes('@') || /[.!?]$/.test(t)) return false;
    if (/^[A-Za-zÄÖÜäöüß0-9_\s/-]+$/.test(t)) {
      validHeaders++;
    }
  }
  return validHeaders === cells.length;
}

/**
 * Parse RFC 4180 CSV/TSV tables (auto-detecting ',', ';', or '\t'), protecting the header row
 * and extracting all data cells with their column header name and exact UTF-16 offsets.
 */
export function parseCsvValueSpans(
  source: string,
  filenameHint?: string
): ParsedStructuredDocument | null {
  const isCsvExt = Boolean(filenameHint && /\.(?:csv|tsv)$/i.test(filenameHint));
  const trimmed = source.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{') || trimmed.startsWith('[') || trimmed.startsWith('<')) {
    return null;
  }

  const candidates = filenameHint?.toLowerCase().endsWith('.tsv')
    ? ['\t', ',', ';']
    : [',', ';', '\t'];

  let bestDelimiter: string | null = null;
  let bestRows: CsvCell[][] | null = null;

  for (const delim of candidates) {
    const rows = parseCsvRows(source, delim);
    if (!rows || rows.length < 2) continue;

    const colCount = rows[0].length;
    if (colCount < 2) continue;

    // All rows must have consistent column count
    const allSameCols = rows.every((r) => r.length === colCount);
    if (!allSameCols) continue;

    if (!isCsvExt && !looksLikeHeaderRow(rows[0])) {
      continue;
    }

    bestDelimiter = delim;
    bestRows = rows;
    break;
  }

  if (!bestDelimiter || !bestRows) {
    return null;
  }

  const headers = bestRows[0].map((c) => c.decoded.trim());
  const valueSpans: StructuredValueSpan[] = [];

  for (let r = 1; r < bestRows.length; r++) {
    const row = bestRows[r];
    for (let c = 0; c < row.length; c++) {
      const cell = row[c];
      if (!cell.decoded.trim()) continue;
      valueSpans.push({
        rawStart: cell.rawStart,
        rawEnd: cell.rawEnd,
        outerStart: cell.outerStart,
        outerEnd: cell.outerEnd,
        decoded: cell.decoded,
        fieldName: headers[c] || `col_${c + 1}`,
        path: `row[${r}].${headers[c] || `col_${c + 1}`}`,
        decodedToRawOffset: cell.decodedToRawOffset,
        escapeKind: cell.quoted ? 'csv-quoted' : 'csv-plain',
        delimiter: bestDelimiter,
      });
    }
  }

  return {
    format: 'csv',
    valueSpans,
    badgeLabel: `CSV (${bestDelimiter === '\t' ? 'TSV' : bestDelimiter}) · Headers Protected`,
    protectedNotice:
      'CSV column headers and delimiters are protected — select text inside a data cell.',
    csvMeta: {
      delimiter: bestDelimiter,
      columnCount: headers.length,
    },
  };
}

export function validateCsvConsistentColumns(source: string, delimiter: string, expectedCols: number): boolean {
  const rows = parseCsvRows(source, delimiter);
  if (!rows || rows.length < 2) return false;
  return rows.every((r) => r.length === expectedCols);
}
