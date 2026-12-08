import type { ParsedStructuredDocument, StructuredValueSpan } from './types';

function decodeXmlEntitiesWithMap(
  source: string,
  rawStart: number,
  rawEnd: number
): { decoded: string; decodedToRawOffset: number[] } {
  let decoded = '';
  const map: number[] = [];
  let i = rawStart;

  while (i < rawEnd) {
    if (source[i] === '&') {
      const semi = source.indexOf(';', i + 1);
      if (semi !== -1 && semi < rawEnd && semi - i <= 10) {
        const entity = source.slice(i + 1, semi);
        let ch: string | null = null;
        if (entity === 'amp') ch = '&';
        else if (entity === 'lt') ch = '<';
        else if (entity === 'gt') ch = '>';
        else if (entity === 'quot') ch = '"';
        else if (entity === 'apos') ch = "'";
        else if (entity.startsWith('#x') || entity.startsWith('#X')) {
          const code = parseInt(entity.slice(2), 16);
          if (!Number.isNaN(code) && code > 0 && code <= 0x10ffff) {
            ch = String.fromCodePoint(code);
          }
        } else if (entity.startsWith('#')) {
          const code = parseInt(entity.slice(1), 10);
          if (!Number.isNaN(code) && code > 0 && code <= 0x10ffff) {
            ch = String.fromCodePoint(code);
          }
        }
        if (ch !== null) {
          for (let k = 0; k < ch.length; k++) {
            map.push(i);
          }
          decoded += ch;
          i = semi + 1;
          continue;
        }
      }
    }
    map.push(i);
    decoded += source[i];
    i += 1;
  }
  map.push(rawEnd);

  return { decoded, decodedToRawOffset: map };
}

function localTagName(tagName: string): string {
  const colon = tagName.lastIndexOf(':');
  return colon >= 0 ? tagName.slice(colon + 1) : tagName;
}

/**
 * Parse well-formed XML and extract all element text nodes, CDATA bodies, and attribute values
 * with exact UTF-16 offsets, strictly excluding all tag names, attribute names, comments, and declarations.
 */
export function parseXmlValueSpans(source: string): ParsedStructuredDocument | null {
  const trimmed = source.trim();
  if (!trimmed.startsWith('<') || !trimmed.endsWith('>')) {
    return null;
  }

  const len = source.length;
  let i = 0;
  const tagStack: string[] = [];
  const valueSpans: StructuredValueSpan[] = [];
  let rootElementCount = 0;
  let sawAnyElement = false;

  const buildPath = (extraAttr?: string) => {
    const base = '/' + tagStack.join('/');
    return extraAttr ? `${base}/@${extraAttr}` : base;
  };

  while (i < len) {
    if (source[i] === '<') {
      // Comment <!-- ... -->
      if (source.startsWith('<!--', i)) {
        const end = source.indexOf('-->', i + 4);
        if (end === -1) return null;
        i = end + 3;
        continue;
      }

      // CDATA <![CDATA[ ... ]]>
      if (source.startsWith('<![CDATA[', i)) {
        const end = source.indexOf(']]>', i + 9);
        if (end === -1 || tagStack.length === 0) return null;
        const rawStart = i + 9;
        const rawEnd = end;
        const decoded = source.slice(rawStart, rawEnd);
        if (decoded.trim().length > 0) {
          const map: number[] = [];
          for (let p = rawStart; p <= rawEnd; p++) map.push(p);
          valueSpans.push({
            rawStart,
            rawEnd,
            outerStart: rawStart,
            outerEnd: rawEnd,
            decoded,
            fieldName: localTagName(tagStack[tagStack.length - 1]),
            path: buildPath(),
            decodedToRawOffset: map,
            escapeKind: 'plain',
          });
        }
        i = end + 3;
        continue;
      }

      // Processing instruction <? ... ?>
      if (source.startsWith('<?', i)) {
        const end = source.indexOf('?>', i + 2);
        if (end === -1) return null;
        i = end + 2;
        continue;
      }

      // DOCTYPE / declaration <! ... >
      if (source.startsWith('<!', i)) {
        const end = source.indexOf('>', i + 2);
        if (end === -1) return null;
        i = end + 1;
        continue;
      }

      // Closing tag </tag>
      if (source.startsWith('</', i)) {
        const closeMatch = /^<\/([A-Za-z_][\w:.-]*)\s*>/.exec(source.slice(i));
        if (!closeMatch) return null;
        const closingName = closeMatch[1];
        if (tagStack.length === 0 || tagStack[tagStack.length - 1] !== closingName) {
          return null;
        }
        tagStack.pop();
        i += closeMatch[0].length;
        continue;
      }

      // Opening or self-closing tag <tag attr="val" ...>
      const nameMatch = /^<([A-Za-z_][\w:.-]*)/.exec(source.slice(i));
      if (!nameMatch) return null;
      const tagName = nameMatch[1];
      sawAnyElement = true;
      if (tagStack.length === 0) rootElementCount += 1;
      if (rootElementCount > 1) return null; // XML must have a single root element

      tagStack.push(tagName);
      i += nameMatch[0].length;

      // Parse attributes until '>' or '/>'
      let selfClosing = false;
      while (i < len) {
        while (i < len && /\s/.test(source[i])) i++;
        if (source.startsWith('/>', i)) {
          selfClosing = true;
          i += 2;
          break;
        }
        if (source[i] === '>') {
          i += 1;
          break;
        }
        // Attribute name
        const attrMatch = /^([A-Za-z_][\w:.-]*)\s*=\s*(['"])/.exec(source.slice(i));
        if (!attrMatch) return null;
        const attrName = attrMatch[1];
        const quote = attrMatch[2];
        const quoteStart = i + attrMatch[0].length - 1;
        const valStart = quoteStart + 1;
        const quoteEndIdx = source.indexOf(quote, valStart);
        if (quoteEndIdx === -1) return null;
        const valEnd = quoteEndIdx;

        // Skip XML namespace declarations (xmlns, xmlns:*) and schema hints (xsi:*)
        const lowerAttr = attrName.toLowerCase();
        if (
          lowerAttr !== 'xmlns' &&
          !lowerAttr.startsWith('xmlns:') &&
          !lowerAttr.startsWith('xsi:')
        ) {
          const { decoded, decodedToRawOffset } = decodeXmlEntitiesWithMap(
            source,
            valStart,
            valEnd
          );
          if (decoded.trim().length > 0) {
            valueSpans.push({
              rawStart: valStart,
              rawEnd: valEnd,
              outerStart: quoteStart,
              outerEnd: quoteEndIdx + 1,
              decoded,
              fieldName: localTagName(attrName),
              path: buildPath(attrName),
              decodedToRawOffset,
              escapeKind: quote === '"' ? 'xml-attr-double' : 'xml-attr-single',
            });
          }
        }

        i = quoteEndIdx + 1;
      }

      if (selfClosing) {
        tagStack.pop();
      }
      continue;
    }

    // Text node between tags
    const nextLt = source.indexOf('<', i);
    const textEnd = nextLt === -1 ? len : nextLt;
    const rawSlice = source.slice(i, textEnd);
    if (tagStack.length === 0) {
      if (rawSlice.trim().length > 0) return null; // stray text outside root element
    } else if (rawSlice.trim().length > 0) {
      const { decoded, decodedToRawOffset } = decodeXmlEntitiesWithMap(source, i, textEnd);
      valueSpans.push({
        rawStart: i,
        rawEnd: textEnd,
        outerStart: i,
        outerEnd: textEnd,
        decoded,
        fieldName: localTagName(tagStack[tagStack.length - 1]),
        path: buildPath(),
        decodedToRawOffset,
        escapeKind: 'xml-text',
      });
    }
    i = textEnd;
  }

  if (!sawAnyElement || tagStack.length !== 0) {
    return null;
  }

  return {
    format: 'xml',
    valueSpans,
    badgeLabel: 'XML · Tags Protected',
    protectedNotice:
      'XML tags, attribute names, and syntax are protected — select text inside an element value or attribute value.',
  };
}

export function validateXmlWellFormed(source: string): boolean {
  const parsed = parseXmlValueSpans(source);
  if (!parsed) return false;
  if (typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(source, 'application/xml');
      return doc.getElementsByTagName('parsererror').length === 0;
    } catch {
      return false;
    }
  }
  return true;
}
