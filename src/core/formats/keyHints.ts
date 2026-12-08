import type { PiiCategory, RawDetection } from '../types';
import type { StructuredValueSpan } from './types';

function normalizeFieldName(name: string): string {
  return name
    .trim()
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .replace(/[\s-]+/g, '_')
    .toLowerCase();
}

const KEY_HINT_PATTERNS: Array<{ re: RegExp; category: PiiCategory }> = [
  {
    re: /^(?:first_?name|last_?name|full_?name|given_?name|sur_?name|family_?name|person_?name|patient_?name|client_?name|customer_?name|user_?name|contact_?name|author|vorname|nachname|name)$/,
    category: 'PERSON',
  },
  {
    re: /^(?:e_?mail|email_?address|mail)$/,
    category: 'EMAIL',
  },
  {
    re: /^(?:phone|phone_?number|tel|telephone|mobile|cell|telefon|telefonnummer|handy)$/,
    category: 'PHONE',
  },
  {
    re: /^(?:iban|bank_?account|account_?iban)$/,
    category: 'IBAN',
  },
  {
    re: /^(?:dob|date_?of_?birth|birth_?date|birthday|geburtsdatum|intake_?date|created_?date|appointment_?date|date|datum)$/,
    category: 'DATE',
  },
  {
    re: /^(?:gender|sex|salutation|honorific|geschlecht|anrede)$/,
    category: 'GENDER',
  },
  {
    re: /^(?:company|organization|organisation|employer|clinic|hospital|institution|firma|arbeitgeber)$/,
    category: 'ORGANIZATION',
  },
  {
    re: /^(?:address|street|street_?address|city|town|postal_?code|zip|zip_?code|location|ort|stadt|strasse|straße|anschrift|plz)$/,
    category: 'LOCATION',
  },
  {
    re: /^(?:ssn|social_?security|tax_?id|steuer_?id|passport|passport_?number|id_?number|national_?id|patient_?id|case_?id|driver_?license|ausweisnummer)$/,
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
  'true',
  'false',
]);

/**
 * Emit high-signal detections for short structured values whose key / XML tag / CSV header
 * explicitly identifies the value as PII.
 */
export function detectFieldHintedPii(
  rawSource: string,
  valueSpans: StructuredValueSpan[]
): RawDetection[] {
  const detections: RawDetection[] = [];

  for (const span of valueSpans) {
    if (!span.fieldName) continue;
    const trimmed = span.decoded.trim();
    if (!trimmed || trimmed.length > 90) continue;
    if (IGNORED_PLACEHOLDER_VALUES.has(trimmed.toLowerCase())) continue;

    const normField = normalizeFieldName(span.fieldName);
    const match = KEY_HINT_PATTERNS.find((p) => p.re.test(normField));
    if (!match) continue;

    // For generic `name` field, skip values with digits/slashes/underscores (like IDs or filenames)
    if (normField === 'name' && (/[0-9/\\_]/.test(trimmed) || trimmed.length > 50)) {
      continue;
    }

    // For DATE hints, skip ISO datetime timestamps with time portion so dateRules catches just YYYY-MM-DD
    if (match.category === 'DATE' && /^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
      continue;
    }

    // Trim leading/trailing whitespace within raw span (useful for XML indented text nodes)
    let start = span.rawStart;
    let end = span.rawEnd;
    while (start < end && /\s/.test(rawSource[start])) start++;
    while (end > start && /\s/.test(rawSource[end - 1])) end--;
    if (end <= start) continue;

    detections.push({
      category: match.category,
      text: rawSource.slice(start, end),
      start,
      end,
      source: 'rule',
      detector: `rule:field-key(${span.fieldName})`,
      confidence: 0.91,
    });
  }

  return detections;
}
