import type { ParsedStructuredDocument, StructuredValueSpan } from './types';

interface LineSlice {
  text: string;
  start: number;
  end: number;
}

function splitLinesWithOffsets(source: string): LineSlice[] {
  const lines: LineSlice[] = [];
  let pos = 0;
  const len = source.length;
  while (pos <= len) {
    const nl = source.indexOf('\n', pos);
    if (nl === -1) {
      lines.push({ text: source.slice(pos), start: pos, end: len });
      break;
    }
    const end = nl > pos && source[nl - 1] === '\r' ? nl - 1 : nl;
    lines.push({ text: source.slice(pos, end), start: pos, end });
    pos = nl + 1;
  }
  return lines;
}

function decodeYamlDoubleQuoted(
  source: string,
  rawStart: number,
  rawEnd: number
): { decoded: string; decodedToRawOffset: number[] } {
  let decoded = '';
  const map: number[] = [];
  let i = rawStart;
  while (i < rawEnd) {
    if (source[i] === '\\' && i + 1 < rawEnd) {
      const escStart = i;
      const next = source[i + 1];
      let emitted = next;
      let step = 2;
      if (next === 'n') emitted = '\n';
      else if (next === 'r') emitted = '\r';
      else if (next === 't') emitted = '\t';
      else if (next === '"') emitted = '"';
      else if (next === '\\') emitted = '\\';
      else if (next === 'u' && /^[0-9a-fA-F]{4}$/.test(source.slice(i + 2, i + 6))) {
        emitted = String.fromCharCode(parseInt(source.slice(i + 2, i + 6), 16));
        step = 6;
      }
      map.push(escStart);
      decoded += emitted;
      i += step;
    } else {
      map.push(i);
      decoded += source[i];
      i += 1;
    }
  }
  map.push(rawEnd);
  return { decoded, decodedToRawOffset: map };
}

function decodeYamlSingleQuoted(
  source: string,
  rawStart: number,
  rawEnd: number
): { decoded: string; decodedToRawOffset: number[] } {
  let decoded = '';
  const map: number[] = [];
  let i = rawStart;
  while (i < rawEnd) {
    if (source[i] === "'" && i + 1 < rawEnd && source[i + 1] === "'") {
      map.push(i);
      decoded += "'";
      i += 2;
    } else {
      map.push(i);
      decoded += source[i];
      i += 1;
    }
  }
  map.push(rawEnd);
  return { decoded, decodedToRawOffset: map };
}

function buildIdentityMap(rawStart: number, rawEnd: number): number[] {
  const map: number[] = [];
  for (let i = rawStart; i <= rawEnd; i++) map.push(i);
  return map;
}

/**
 * Find the start of an inline comment (` #...`) outside quotes.
 */
function findInlineCommentStart(line: string): number {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inDouble) {
      if (ch === '\\') {
        i++;
      } else if (ch === '"') {
        inDouble = false;
      }
    } else if (inSingle) {
      if (ch === "'" && line[i + 1] === "'") {
        i++;
      } else if (ch === "'") {
        inSingle = false;
      }
    } else {
      if (ch === '"') inDouble = true;
      else if (ch === "'") inSingle = true;
      else if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) {
        return i;
      }
    }
  }
  return -1;
}

/**
 * Find the separator colon `:` in a YAML mapping entry (`key: value` or `"key": value`),
 * returning the colon index or -1 if this line is not a key-value mapping.
 */
function findMappingColon(segment: string): { key: string; colonIdx: number } | null {
  const trimmedStart = segment.length - segment.trimStart().length;
  const rest = segment.slice(trimmedStart);
  if (!rest || rest.startsWith('#') || rest.startsWith('- ') || rest === '-') return null;

  // Quoted key: "foo": ... or 'foo': ...
  if (rest[0] === '"' || rest[0] === "'") {
    const q = rest[0];
    let i = 1;
    while (i < rest.length) {
      if (q === '"' && rest[i] === '\\') {
        i += 2;
        continue;
      }
      if (q === "'" && rest[i] === "'" && rest[i + 1] === "'") {
        i += 2;
        continue;
      }
      if (rest[i] === q) {
        const afterQuote = rest.slice(i + 1);
        const colonMatch = /^\s*:(?=\s|$)/.exec(afterQuote);
        if (!colonMatch) return null;
        const colonIdx = trimmedStart + i + 1 + colonMatch[0].indexOf(':');
        return { key: rest.slice(1, i), colonIdx };
      }
      i++;
    }
    return null;
  }

  // Unquoted YAML key: identifier-style (letters, digits, _, -, ., /, space up to 1-2 short words)
  // Must NOT start with flow indicators or look like a long prose sentence
  const keyMatch = /^([A-Za-z0-9_./@-][A-Za-z0-9_./@ -]{0,48}?)\s*:(?=\s|$)/.exec(rest);
  if (!keyMatch) return null;
  const rawKey = keyMatch[1].trim();
  // Reject prose-like keys with > 3 words unless filename explicitly says .yaml/.yml
  if (rawKey.split(/\s+/).length > 3) return null;
  const colonIdx = trimmedStart + keyMatch[0].lastIndexOf(':');
  return { key: rawKey, colonIdx };
}

function isYamlPrimitiveLiteral(val: string): boolean {
  const lower = val.toLowerCase();
  if (lower === 'true' || lower === 'false' || lower === 'null' || lower === '~') return true;
  if (/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(val)) return true;
  return false;
}

function extractScalarSpan(
  source: string,
  absStart: number,
  absEnd: number,
  fieldName: string | undefined,
  path: string,
  out: StructuredValueSpan[]
) {
  let s = absStart;
  let e = absEnd;
  while (s < e && /\s/.test(source[s])) s++;
  while (e > s && /\s/.test(source[e - 1])) e--;
  if (e <= s) return;

  const raw = source.slice(s, e);

  // Skip YAML anchors/aliases alone
  if (/^[&*][^\s]+$/.test(raw)) return;

  // Inline flow sequence: [a, b, "c"]
  if (raw.startsWith('[') && raw.endsWith(']')) {
    let idx = s + 1;
    const limit = e - 1;
    let itemIdx = 0;
    while (idx < limit) {
      while (idx < limit && /\s/.test(source[idx])) idx++;
      if (idx >= limit) break;
      const itemStart = idx;
      let inS = false;
      let inD = false;
      while (idx < limit) {
        const ch = source[idx];
        if (inD) {
          if (ch === '\\') idx += 2;
          else {
            if (ch === '"') inD = false;
            idx++;
          }
        } else if (inS) {
          if (ch === "'" && source[idx + 1] === "'") idx += 2;
          else {
            if (ch === "'") inS = false;
            idx++;
          }
        } else if (ch === ',') {
          break;
        } else {
          if (ch === '"') inD = true;
          else if (ch === "'") inS = true;
          idx++;
        }
      }
      extractScalarSpan(source, itemStart, idx, fieldName, `${path}[${itemIdx++}]`, out);
      if (idx < limit && source[idx] === ',') idx++;
    }
    return;
  }

  // Inline flow mapping: { key: val, key2: "val2" }
  if (raw.startsWith('{') && raw.endsWith('}')) {
    let idx = s + 1;
    const limit = e - 1;
    while (idx < limit) {
      while (idx < limit && /\s/.test(source[idx])) idx++;
      if (idx >= limit) break;
      const entryStart = idx;
      let inS = false;
      let inD = false;
      while (idx < limit) {
        const ch = source[idx];
        if (inD) {
          if (ch === '\\') idx += 2;
          else {
            if (ch === '"') inD = false;
            idx++;
          }
        } else if (inS) {
          if (ch === "'" && source[idx + 1] === "'") idx += 2;
          else {
            if (ch === "'") inS = false;
            idx++;
          }
        } else if (ch === ',') {
          break;
        } else {
          if (ch === '"') inD = true;
          else if (ch === "'") inS = true;
          idx++;
        }
      }
      const entryStr = source.slice(entryStart, idx);
      const mapping = findMappingColon(entryStr);
      if (mapping) {
        extractScalarSpan(
          source,
          entryStart + mapping.colonIdx + 1,
          idx,
          mapping.key,
          `${path}.${mapping.key}`,
          out
        );
      }
      if (idx < limit && source[idx] === ',') idx++;
    }
    return;
  }

  // Double-quoted scalar
  if (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) {
    const innerStart = s + 1;
    const innerEnd = e - 1;
    const { decoded, decodedToRawOffset } = decodeYamlDoubleQuoted(source, innerStart, innerEnd);
    if (decoded.trim().length > 0) {
      out.push({
        rawStart: innerStart,
        rawEnd: innerEnd,
        outerStart: s,
        outerEnd: e,
        decoded,
        fieldName,
        path,
        decodedToRawOffset,
        escapeKind: 'yaml-double',
      });
    }
    return;
  }

  // Single-quoted scalar
  if (raw.startsWith("'") && raw.endsWith("'") && raw.length >= 2) {
    const innerStart = s + 1;
    const innerEnd = e - 1;
    const { decoded, decodedToRawOffset } = decodeYamlSingleQuoted(source, innerStart, innerEnd);
    if (decoded.trim().length > 0) {
      out.push({
        rawStart: innerStart,
        rawEnd: innerEnd,
        outerStart: s,
        outerEnd: e,
        decoded,
        fieldName,
        path,
        decodedToRawOffset,
        escapeKind: 'yaml-single',
      });
    }
    return;
  }

  // Unquoted scalar (skip booleans, null, pure numbers unless a known PII field like phone/ID)
  if (isYamlPrimitiveLiteral(raw)) {
    const isLikelyIdOrPhoneField =
      fieldName && /^(?:phone|tel|mobile|ssn|tax_?id|steuer_?id|zip|plz|postal)/i.test(fieldName);
    if (!isLikelyIdOrPhoneField) return;
  }

  out.push({
    rawStart: s,
    rawEnd: e,
    outerStart: s,
    outerEnd: e,
    decoded: raw,
    fieldName,
    path,
    decodedToRawOffset: buildIdentityMap(s, e),
    escapeKind: 'yaml-plain',
  });
}

/**
 * Parse YAML documents and extract every scalar value (including block scalars and sequence items),
 * strictly excluding all mapping keys, comments, indentation, and list markers.
 */
export function parseYamlValueSpans(
  source: string,
  filenameHint?: string
): ParsedStructuredDocument | null {
  const isYamlExt = Boolean(filenameHint && /\.ya?ml$/i.test(filenameHint));
  const trimmed = source.trim();
  if (!trimmed) return null;
  // Don't treat JSON or XML as YAML
  if (trimmed.startsWith('{') || trimmed.startsWith('[') || trimmed.startsWith('<')) {
    return null;
  }

  const lines = splitLinesWithOffsets(source);
  const valueSpans: StructuredValueSpan[] = [];

  const indentStack: Array<{ indent: number; key: string }> = [];
  let blockScalarIndent: number | null = null;
  let blockScalarField: string | undefined;
  let blockScalarPath = '$';

  let mappingLines = 0;
  let structuredLines = 0;
  let nonStructuralLines = 0;

  const currentPath = () =>
    indentStack.length === 0 ? '$' : '$.' + indentStack.map((x) => x.key).join('.');

  for (const line of lines) {
    const rawLine = line.text;
    const trimmedLine = rawLine.trim();

    if (!trimmedLine) continue;

    const indent = rawLine.length - rawLine.trimStart().length;

    // Inside a block scalar (`|` or `>`)?
    if (blockScalarIndent !== null) {
      if (indent > blockScalarIndent) {
        const contentStart = line.start + indent;
        const contentEnd = line.end;
        const content = source.slice(contentStart, contentEnd);
        if (content.trim().length > 0) {
          valueSpans.push({
            rawStart: contentStart,
            rawEnd: contentEnd,
            outerStart: contentStart,
            outerEnd: contentEnd,
            decoded: content,
            fieldName: blockScalarField,
            path: blockScalarPath,
            decodedToRawOffset: buildIdentityMap(contentStart, contentEnd),
            escapeKind: 'plain',
          });
        }
        structuredLines++;
        continue;
      } else {
        blockScalarIndent = null;
      }
    }

    // Comments and document separators
    if (trimmedLine.startsWith('#') || trimmedLine === '---' || trimmedLine === '...') {
      structuredLines++;
      continue;
    }

    // Pop indent stack to current level
    while (indentStack.length > 0 && indentStack[indentStack.length - 1].indent >= indent) {
      indentStack.pop();
    }

    const commentIdx = findInlineCommentStart(rawLine);
    const effectiveLine = commentIdx >= 0 ? rawLine.slice(0, commentIdx) : rawLine;
    const effectiveEnd = commentIdx >= 0 ? line.start + commentIdx : line.end;

    // Sequence item: `- ...`
    const seqMatch = /^(\s*)-\s+(.*)$/.exec(effectiveLine);
    if (seqMatch) {
      structuredLines++;
      const itemOffset = seqMatch[1].length + 2;
      const itemBody = seqMatch[2];
      const itemAbsStart = line.start + itemOffset;

      // Sequence of mappings: `- name: Tobias König`
      const inlineMap = findMappingColon(itemBody);
      if (inlineMap) {
        mappingLines++;
        indentStack.push({ indent: itemOffset, key: inlineMap.key });
        const afterColonAbs = itemAbsStart + inlineMap.colonIdx + 1;
        const valTrim = source.slice(afterColonAbs, effectiveEnd).trim();
        if (/^[|>][+-]?\d*$/.test(valTrim)) {
          blockScalarIndent = itemOffset;
          blockScalarField = inlineMap.key;
          blockScalarPath = currentPath();
        } else if (valTrim) {
          extractScalarSpan(
            source,
            afterColonAbs,
            effectiveEnd,
            inlineMap.key,
            currentPath(),
            valueSpans
          );
        }
      } else {
        const parentKey = indentStack[indentStack.length - 1]?.key;
        extractScalarSpan(
          source,
          itemAbsStart,
          effectiveEnd,
          parentKey,
          `${currentPath()}[]`,
          valueSpans
        );
      }
      continue;
    }

    // Standard mapping: `key: value`
    const mapping = findMappingColon(effectiveLine);
    if (mapping) {
      mappingLines++;
      structuredLines++;
      indentStack.push({ indent, key: mapping.key });
      const afterColonAbs = line.start + mapping.colonIdx + 1;
      const valTrim = source.slice(afterColonAbs, effectiveEnd).trim();

      if (/^[|>][+-]?\d*$/.test(valTrim)) {
        blockScalarIndent = indent;
        blockScalarField = mapping.key;
        blockScalarPath = currentPath();
      } else if (valTrim) {
        extractScalarSpan(
          source,
          afterColonAbs,
          effectiveEnd,
          mapping.key,
          currentPath(),
          valueSpans
        );
      }
      continue;
    }

    nonStructuralLines++;
  }

  // Strict auto-detection gate so prose documents (like Case Notes) are never misclassified as YAML
  if (!isYamlExt) {
    if (mappingLines < 2) return null;
    if (nonStructuralLines > 0) return null;
    if (structuredLines === 0) return null;
  } else if (mappingLines === 0 && valueSpans.length === 0) {
    return null;
  }

  return {
    format: 'yaml',
    valueSpans,
    badgeLabel: 'YAML · Keys Protected',
    protectedNotice:
      'YAML keys, comments, and structure are protected — select text inside a YAML value.',
  };
}
