import type { RawDetection } from '../types';

const EN_MONTHS_FULL = [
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
];

const EN_MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const DE_MONTHS_FULL = [
  'Januar',
  'Februar',
  'März',
  'April',
  'Mai',
  'Juni',
  'Juli',
  'August',
  'September',
  'Oktober',
  'November',
  'Dezember',
];

const DE_MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mär',
  'Apr',
  'Mai',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Okt',
  'Nov',
  'Dez',
];

const MONTH_LOOKUP: Record<string, { month: number; lang: 'en' | 'de'; short: boolean }> = {
  january: { month: 1, lang: 'en', short: false },
  february: { month: 2, lang: 'en', short: false },
  march: { month: 3, lang: 'en', short: false },
  april: { month: 4, lang: 'en', short: false },
  may: { month: 5, lang: 'en', short: false },
  june: { month: 6, lang: 'en', short: false },
  july: { month: 7, lang: 'en', short: false },
  august: { month: 8, lang: 'en', short: false },
  september: { month: 9, lang: 'en', short: false },
  october: { month: 10, lang: 'en', short: false },
  november: { month: 11, lang: 'en', short: false },
  december: { month: 12, lang: 'en', short: false },
  jan: { month: 1, lang: 'en', short: true },
  feb: { month: 2, lang: 'en', short: true },
  mar: { month: 3, lang: 'en', short: true },
  apr: { month: 4, lang: 'en', short: true },
  jun: { month: 6, lang: 'en', short: true },
  jul: { month: 7, lang: 'en', short: true },
  aug: { month: 8, lang: 'en', short: true },
  sep: { month: 9, lang: 'en', short: true },
  sept: { month: 9, lang: 'en', short: true },
  oct: { month: 10, lang: 'en', short: true },
  nov: { month: 11, lang: 'en', short: true },
  dec: { month: 12, lang: 'en', short: true },
  januar: { month: 1, lang: 'de', short: false },
  jänner: { month: 1, lang: 'de', short: false },
  februar: { month: 2, lang: 'de', short: false },
  märz: { month: 3, lang: 'de', short: false },
  maerz: { month: 3, lang: 'de', short: false },
  mär: { month: 3, lang: 'de', short: true },
  mrz: { month: 3, lang: 'de', short: true },
  mai: { month: 5, lang: 'de', short: false },
  juni: { month: 6, lang: 'de', short: false },
  juli: { month: 7, lang: 'de', short: false },
  oktober: { month: 10, lang: 'de', short: false },
  okt: { month: 10, lang: 'de', short: true },
  dezember: { month: 12, lang: 'de', short: false },
  dez: { month: 12, lang: 'de', short: true },
};

type ParsedDateFormat =
  | { kind: 'iso'; sep: string; padMonth: boolean; padDay: boolean }
  | { kind: 'dmy'; sep: string; padMonth: boolean; padDay: boolean; twoDigitYear: boolean }
  | { kind: 'mdy'; sep: string; padMonth: boolean; padDay: boolean; twoDigitYear: boolean }
  | {
      kind: 'de_named';
      short: boolean;
      hasDotAfterMonth: boolean;
      padDay: boolean;
    }
  | {
      kind: 'en_mdy_named';
      short: boolean;
      hasDotAfterMonth: boolean;
      hasComma: boolean;
      hasOrdinal: boolean;
      padDay: boolean;
    }
  | {
      kind: 'en_dmy_named';
      short: boolean;
      hasDotAfterMonth: boolean;
      hasOrdinal: boolean;
      padDay: boolean;
    };

export interface ParsedDate {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  format: ParsedDateFormat;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1850 || year > 2150) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

function expandTwoDigitYear(y: number): number {
  return y <= 35 ? 2000 + y : 1900 + y;
}

function ordinalSuffix(day: number): string {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return 'th';
  switch (day % 10) {
    case 1:
      return 'st';
    case 2:
      return 'nd';
    case 3:
      return 'rd';
    default:
      return 'th';
  }
}

function pad2(n: number, pad: boolean): string {
  return pad ? String(n).padStart(2, '0') : String(n);
}

const MONTH_NAME_PATTERN =
  '(?:January|February|March|April|May|June|July|August|September|October|November|December|Januar|Jänner|Februar|März|Maerz|Mai|Juni|Juli|Oktober|Dezember|Sept|Jan|Feb|Mar|Mär|Mrz|Apr|Jun|Jul|Aug|Sep|Oct|Okt|Nov|Dec|Dez)';

/**
 * Parse a single date string in ISO, German, or English formats.
 */
export function parseDateString(raw: string): ParsedDate | null {
  const s = raw.trim();

  // 1. ISO: YYYY-MM-DD or YYYY/MM/DD
  const iso = /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})$/.exec(s);
  if (iso) {
    const year = Number(iso[1]);
    const month = Number(iso[3]);
    const day = Number(iso[4]);
    if (isValidCalendarDate(year, month, day)) {
      return {
        year,
        month,
        day,
        format: {
          kind: 'iso',
          sep: iso[2],
          padMonth: iso[3].length === 2,
          padDay: iso[4].length === 2,
        },
      };
    }
  }

  // 2. German dot date: DD.MM.YYYY or DD.MM.YY
  const deDot = /^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})$/.exec(s);
  if (deDot) {
    const day = Number(deDot[1]);
    const month = Number(deDot[2]);
    const twoDigitYear = deDot[3].length === 2;
    const year = twoDigitYear ? expandTwoDigitYear(Number(deDot[3])) : Number(deDot[3]);
    if (isValidCalendarDate(year, month, day)) {
      return {
        year,
        month,
        day,
        format: {
          kind: 'dmy',
          sep: '.',
          padDay: deDot[1].length === 2,
          padMonth: deDot[2].length === 2,
          twoDigitYear,
        },
      };
    }
  }

  // 3. Slash or dash numeric: DD/MM/YYYY or MM/DD/YYYY
  const slash = /^(\d{1,2})([/-])(\d{1,2})\2(\d{2}|\d{4})$/.exec(s);
  if (slash) {
    const first = Number(slash[1]);
    const second = Number(slash[3]);
    const twoDigitYear = slash[4].length === 2;
    const year = twoDigitYear ? expandTwoDigitYear(Number(slash[4])) : Number(slash[4]);

    // If second > 12, it must be MDY (US)
    if (second > 12 && isValidCalendarDate(year, first, second)) {
      return {
        year,
        month: first,
        day: second,
        format: {
          kind: 'mdy',
          sep: slash[2],
          padMonth: slash[1].length === 2,
          padDay: slash[3].length === 2,
          twoDigitYear,
        },
      };
    }
    // Otherwise prefer DMY if valid, else MDY
    if (isValidCalendarDate(year, second, first)) {
      return {
        year,
        month: second,
        day: first,
        format: {
          kind: 'dmy',
          sep: slash[2],
          padDay: slash[1].length === 2,
          padMonth: slash[3].length === 2,
          twoDigitYear,
        },
      };
    }
    if (isValidCalendarDate(year, first, second)) {
      return {
        year,
        month: first,
        day: second,
        format: {
          kind: 'mdy',
          sep: slash[2],
          padMonth: slash[1].length === 2,
          padDay: slash[3].length === 2,
          twoDigitYear,
        },
      };
    }
  }

  // 4. German named month: "14. März 2024" or "14. Dez. 2024"
  const deNamed = new RegExp(
    `^(\\d{1,2})\\.\\s+(${MONTH_NAME_PATTERN})(\\.?)\\s+(\\d{4})$`,
    'i'
  ).exec(s);
  if (deNamed) {
    const day = Number(deNamed[1]);
    const mInfo = MONTH_LOOKUP[deNamed[2].toLowerCase()];
    const year = Number(deNamed[4]);
    if (mInfo && isValidCalendarDate(year, mInfo.month, day)) {
      return {
        year,
        month: mInfo.month,
        day,
        format: {
          kind: 'de_named',
          short: mInfo.short || deNamed[3] === '.',
          hasDotAfterMonth: deNamed[3] === '.',
          padDay: deNamed[1].length === 2 && deNamed[1].startsWith('0'),
        },
      };
    }
  }

  // 5. English Month Day, Year: "March 14, 2024", "Mar. 14th, 2024", "March 14 2024"
  const enMdy = new RegExp(
    `^(${MONTH_NAME_PATTERN})(\\.?)\\s+(\\d{1,2})(st|nd|rd|th)?(,?)\\s+(\\d{4})$`,
    'i'
  ).exec(s);
  if (enMdy) {
    const mInfo = MONTH_LOOKUP[enMdy[1].toLowerCase()];
    const day = Number(enMdy[3]);
    const year = Number(enMdy[6]);
    if (mInfo && isValidCalendarDate(year, mInfo.month, day)) {
      return {
        year,
        month: mInfo.month,
        day,
        format: {
          kind: 'en_mdy_named',
          short: mInfo.short || enMdy[2] === '.',
          hasDotAfterMonth: enMdy[2] === '.',
          hasOrdinal: Boolean(enMdy[4]),
          hasComma: enMdy[5] === ',',
          padDay: enMdy[3].length === 2 && enMdy[3].startsWith('0'),
        },
      };
    }
  }

  // 6. English Day Month Year: "14 March 2024", "14th March 2024"
  const enDmy = new RegExp(
    `^(\\d{1,2})(st|nd|rd|th)?\\s+(${MONTH_NAME_PATTERN})(\\.?)\\s+(\\d{4})$`,
    'i'
  ).exec(s);
  if (enDmy) {
    const day = Number(enDmy[1]);
    const mInfo = MONTH_LOOKUP[enDmy[3].toLowerCase()];
    const year = Number(enDmy[5]);
    if (mInfo && isValidCalendarDate(year, mInfo.month, day)) {
      return {
        year,
        month: mInfo.month,
        day,
        format: {
          kind: 'en_dmy_named',
          short: mInfo.short || enDmy[4] === '.',
          hasDotAfterMonth: enDmy[4] === '.',
          hasOrdinal: Boolean(enDmy[2]),
          padDay: enDmy[1].length === 2 && enDmy[1].startsWith('0'),
        },
      };
    }
  }

  return null;
}

/**
 * Format a parsed date shifted by `offsetDays` while preserving its original format.
 */
export function shiftDateString(raw: string, offsetDays: number): string {
  const parsed = parseDateString(raw);
  if (!parsed) {
    return '[DATE]';
  }

  const shifted = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + offsetDays));
  const y = shifted.getUTCFullYear();
  const m = shifted.getUTCMonth() + 1;
  const d = shifted.getUTCDate();
  const y2 = String(y % 100).padStart(2, '0');

  const fmt = parsed.format;
  switch (fmt.kind) {
    case 'iso':
      return `${y}${fmt.sep}${pad2(m, fmt.padMonth)}${fmt.sep}${pad2(d, fmt.padDay)}`;
    case 'dmy':
      return `${pad2(d, fmt.padDay)}${fmt.sep}${pad2(m, fmt.padMonth)}${fmt.sep}${fmt.twoDigitYear ? y2 : y}`;
    case 'mdy':
      return `${pad2(m, fmt.padMonth)}${fmt.sep}${pad2(d, fmt.padDay)}${fmt.sep}${fmt.twoDigitYear ? y2 : y}`;
    case 'de_named': {
      const mName = fmt.short ? DE_MONTHS_SHORT[m - 1] : DE_MONTHS_FULL[m - 1];
      const dot = fmt.hasDotAfterMonth && mName.length <= 3 && mName !== 'Mai' ? '.' : '';
      return `${pad2(d, fmt.padDay)}. ${mName}${dot} ${y}`;
    }
    case 'en_mdy_named': {
      const mName = fmt.short ? EN_MONTHS_SHORT[m - 1] : EN_MONTHS_FULL[m - 1];
      const dot = fmt.hasDotAfterMonth && mName.length <= 3 && mName !== 'May' ? '.' : '';
      const ord = fmt.hasOrdinal ? ordinalSuffix(d) : '';
      const comma = fmt.hasComma ? ',' : '';
      return `${mName}${dot} ${pad2(d, fmt.padDay)}${ord}${comma} ${y}`;
    }
    case 'en_dmy_named': {
      const mName = fmt.short ? EN_MONTHS_SHORT[m - 1] : EN_MONTHS_FULL[m - 1];
      const dot = fmt.hasDotAfterMonth && mName.length <= 3 && mName !== 'May' ? '.' : '';
      const ord = fmt.hasOrdinal ? ordinalSuffix(d) : '';
      return `${pad2(d, fmt.padDay)}${ord} ${mName}${dot} ${y}`;
    }
  }
}

export function detectDates(text: string): RawDetection[] {
  const results: RawDetection[] = [];

  const patterns: Array<{ regex: RegExp; detector: string; confidence: number }> = [
    // ISO YYYY-MM-DD
    {
      regex: /\b\d{4}-\d{1,2}-\d{1,2}\b/g,
      detector: 'rule:date-iso',
      confidence: 0.98,
    },
    // German DD.MM.YYYY or DD.MM.YY
    {
      regex: /\b\d{1,2}\.\d{1,2}\.(?:\d{4}|\d{2})\b/g,
      detector: 'rule:date-de-dot',
      confidence: 0.96,
    },
    // Slash dates DD/MM/YYYY or MM/DD/YYYY
    {
      regex: /\b\d{1,2}\/\d{1,2}\/(?:\d{4}|\d{2})\b/g,
      detector: 'rule:date-slash',
      confidence: 0.94,
    },
    // German named month: 14. März 2024
    {
      regex: new RegExp(`\\b\\d{1,2}\\.\\s+${MONTH_NAME_PATTERN}\\.?\\s+\\d{4}\\b`, 'gi'),
      detector: 'rule:date-de-named',
      confidence: 0.98,
    },
    // English Month Day, Year: March 14, 2024
    {
      regex: new RegExp(
        `\\b${MONTH_NAME_PATTERN}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4}\\b`,
        'gi'
      ),
      detector: 'rule:date-en-mdy',
      confidence: 0.98,
    },
    // English Day Month Year: 14 March 2024
    {
      regex: new RegExp(
        `\\b\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH_NAME_PATTERN}\\.?\\s+\\d{4}\\b`,
        'gi'
      ),
      detector: 'rule:date-en-dmy',
      confidence: 0.97,
    },
  ];

  for (const { regex, detector, confidence } of patterns) {
    regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text)) !== null) {
      const matched = m[0];
      if (parseDateString(matched)) {
        results.push({
          category: 'DATE',
          text: matched,
          start: m.index,
          end: m.index + matched.length,
          source: 'rule',
          detector,
          confidence,
        });
      }
    }
  }

  return results;
}
