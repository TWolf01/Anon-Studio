import type { PiiCategory } from './types';

export type NameGenderHint = 'female' | 'male' | 'neutral';

const FEMALE_FIRST_NAMES = [
  'Clara',
  'Hannah',
  'Nora',
  'Miriam',
  'Lea',
  'Elena',
  'Amelie',
  'Sophie',
  'Tessa',
  'Klara',
  'Mina',
  'Freja',
  'Alina',
  'Lina',
  'Paula',
  'Julia',
  'Laura',
  'Johanna',
  'Maya',
  'Eva',
];

const MALE_FIRST_NAMES = [
  'Jonas',
  'Lukas',
  'Felix',
  'Tobias',
  'Simon',
  'David',
  'Moritz',
  'Henrik',
  'Julian',
  'Jakob',
  'Oskar',
  'Emil',
  'Bastian',
  'Anton',
  'Daniel',
  'Martin',
  'Stefan',
  'Philipp',
  'Niklas',
  'Oliver',
];

const NEUTRAL_FIRST_NAMES = [
  'Robin',
  'Alex',
  'Kim',
  'Sam',
  'Sascha',
  'Luca',
  'Jamie',
  'Taylor',
  'Morgan',
  'Casey',
];

const ALL_FIRST_NAMES = [
  ...FEMALE_FIRST_NAMES,
  ...MALE_FIRST_NAMES,
  ...NEUTRAL_FIRST_NAMES,
];

const LAST_NAMES = [
  'Brenner',
  'Vogel',
  'Lindner',
  'Richter',
  'Keller',
  'Hartmann',
  'Berger',
  'Seidel',
  'Sommer',
  'Albrecht',
  'Kramer',
  'Baumann',
  'Winkler',
  'Brandt',
  'Schuster',
  'Lorenz',
  'Pfeiffer',
  'Bauer',
  'Neumann',
  'Fuchs',
  'Winter',
  'Sauer',
  'Langer',
  'Arnold',
  'Steinbach',
  'Mercer',
  'Foster',
  'Bennett',
  'Harlow',
  'Sutton',
];

const KNOWN_FEMALE_GIVEN = new Set([
  'elena',
  'katharina',
  'priya',
  'sarah',
  'anna',
  'maria',
  'mara',
  'lisa',
  'julia',
  'laura',
  'sophie',
  'hannah',
  'clara',
  'emma',
  'emily',
  'olivia',
  'sophia',
  'nina',
  'petra',
  'sabine',
  'andrea',
  'claudia',
  'monika',
  'susanne',
  'birgit',
  'nicole',
  'melanie',
  'jennifer',
  'jessica',
  'rachel',
  'rebecca',
  'catherine',
  'elizabeth',
  'charlotte',
  'amelia',
  'isabella',
  'mia',
  'chloe',
  'grace',
  'victoria',
  'natalie',
  'miriam',
  'franziska',
  'leonie',
  'johanna',
  'lena',
  'marie',
  'eva',
  'katrin',
  'anja',
  'stefanie',
]);

const KNOWN_MALE_GIVEN = new Set([
  'tobias',
  'marcus',
  'markus',
  'lukas',
  'lucas',
  'max',
  'thomas',
  'michael',
  'andreas',
  'stefan',
  'christian',
  'martin',
  'daniel',
  'alexander',
  'sebastian',
  'jan',
  'tim',
  'florian',
  'matthias',
  'patrick',
  'peter',
  'frank',
  'jürgen',
  'klaus',
  'wolfgang',
  'hans',
  'david',
  'john',
  'james',
  'robert',
  'william',
  'richard',
  'joseph',
  'charles',
  'christopher',
  'matthew',
  'anthony',
  'andrew',
  'joshua',
  'ryan',
  'benjamin',
  'samuel',
  'jonas',
  'felix',
  'leon',
  'paul',
  'moritz',
  'philipp',
  'niklas',
  'jakob',
  'henrik',
  'oliver',
  'simon',
  'aarav',
  'rahul',
  'rohan',
]);

const ORGANIZATIONS = [
  'Helios Consulting Group',
  'Nordlicht Systems GmbH',
  'Meridian Research Institute',
  'Alpenwerk AG',
  'Veritas Civic Foundation',
  'Borealis Labs Ltd.',
  'Kestrel Health Center',
  'Rheinblick Media GmbH',
  'Solstice Analytics Inc.',
  'Lindenhof Klinikum',
  'Aurelia Partners SE',
  'Castor Logistics AG',
];

const CITIES = [
  'Bremen',
  'Freiburg',
  'Lübeck',
  'Regensburg',
  'Heidelberg',
  'Münster',
  'Aachen',
  'Erfurt',
  'Bristol',
  'Sheffield',
  'Norwich',
  'Exeter',
  'Portland',
  'Madison',
];

const STREETS = [
  'Ahornweg 18',
  'Birkenallee 42',
  'Kastanienstraße 7',
  'Parkring 29',
  'Sonnenplatz 11',
  '48 Maple Lane',
  '19 Cedar Avenue',
  '310 Oakwood Drive',
  '64 Willow Street',
  '12 Harbor Road',
];

const EMAIL_DOMAINS = [
  'example.org',
  'example.net',
  'mail.example.org',
  'contact.example.net',
];

/**
 * Infer an optional gender hint for a person name from nearby context
 * (salutations like Ms./Frau/Mr./Herr, explicit parentheticals) or common given names.
 */
export function inferPersonGenderHint(
  canonicalText: string,
  sourceText: string,
  occurrenceStarts: number[]
): NameGenderHint {
  for (const start of occurrenceStarts) {
    const before = sourceText.slice(Math.max(0, start - 18), start);
    const after = sourceText.slice(start, Math.min(sourceText.length, start + canonicalText.length + 24));

    if (/\b(?:Mrs\.|Ms\.|Miss|Frau|Fräulein)\s+(?:(?:Dr\.|Prof\.)\s+)?$/i.test(before)) {
      return 'female';
    }
    if (/\b(?:Mr\.|Herrn|Herr)\s+(?:(?:Dr\.|Prof\.)\s+)?$/i.test(before)) {
      return 'male';
    }
    if (/\(\s*(?:female|weiblich)\s*\)/i.test(after)) {
      return 'female';
    }
    if (/\(\s*(?:male|männlich)\s*\)/i.test(after)) {
      return 'male';
    }
  }

  const firstToken = canonicalText
    .trim()
    .split(/\s+/)[0]
    ?.toLowerCase()
    .replace(/[.,;:!?'"()]+$/g, '');

  if (firstToken) {
    if (KNOWN_FEMALE_GIVEN.has(firstToken)) return 'female';
    if (KNOWN_MALE_GIVEN.has(firstToken)) return 'male';
  }
  return 'neutral';
}

/**
 * Deterministic 32-bit FNV-1a hash.
 */
export function fnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Deterministic mulberry32 PRNG.
 */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateSeed(): number {
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return arr[0] || 1337;
  }
  return Math.floor(Math.random() * 0xffffffff) || 1337;
}

/**
 * Generate a random non-zero date shift between ±30 and ±365 days.
 */
export function generateRandomDateShift(seed?: number): number {
  const rng = createRng(seed ?? generateSeed());
  const magnitude = 30 + Math.floor(rng() * 336); // 30..365
  const sign = rng() < 0.5 ? -1 : 1;
  return sign * magnitude;
}

function isCollision(
  candidate: string,
  used: Set<string>,
  sourceLower: string,
  checkWordTokens = false
): boolean {
  const lower = candidate.toLowerCase();
  if (used.has(lower)) return true;
  if (sourceLower && sourceLower.includes(lower)) return true;
  if (checkWordTokens && sourceLower) {
    const tokens = lower.split(/\s+/).filter((w) => w.length >= 2);
    for (const token of tokens) {
      const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'u').test(sourceLower)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Generate a realistic, collision-free pseudonym for a given PII category & canonical text.
 */
export function generatePseudonym(
  category: PiiCategory,
  canonicalText: string,
  seed: number,
  usedPseudonyms: Set<string>,
  sourceTextLower: string,
  genderHint: NameGenderHint = 'neutral'
): string {
  const baseSeed = (seed ^ fnv1a(`${category}:${canonicalText.toLowerCase()}`)) >>> 0;
  const rng = createRng(baseSeed);

  if (category === 'PERSON') {
    const words = canonicalText.trim().split(/\s+/).filter(Boolean);
    const isSingleWord = words.length === 1;
    const firstPool =
      genderHint === 'female'
        ? FEMALE_FIRST_NAMES
        : genderHint === 'male'
          ? MALE_FIRST_NAMES
          : ALL_FIRST_NAMES;

    for (let attempt = 0; attempt < 200; attempt++) {
      const first = firstPool[Math.floor(rng() * firstPool.length)];
      const last = LAST_NAMES[Math.floor(rng() * LAST_NAMES.length)];
      const candidate = isSingleWord ? last : `${first} ${last}`;
      if (!isCollision(candidate, usedPseudonyms, sourceTextLower, true)) {
        usedPseudonyms.add(candidate.toLowerCase());
        return candidate;
      }
    }
    const fallback = `Person ${usedPseudonyms.size + 1}`;
    usedPseudonyms.add(fallback.toLowerCase());
    return fallback;
  }

  if (category === 'ORGANIZATION') {
    for (let attempt = 0; attempt < 100; attempt++) {
      const candidate = ORGANIZATIONS[Math.floor(rng() * ORGANIZATIONS.length)];
      if (!isCollision(candidate, usedPseudonyms, sourceTextLower)) {
        usedPseudonyms.add(candidate.toLowerCase());
        return candidate;
      }
    }
    const fallback = `Organization ${usedPseudonyms.size + 1}`;
    usedPseudonyms.add(fallback.toLowerCase());
    return fallback;
  }

  if (category === 'LOCATION') {
    const hasDigits = /\d/.test(canonicalText);
    const isPlzCity = /^\d{5}\s+/.test(canonicalText.trim());
    const pool = hasDigits && !isPlzCity ? STREETS : CITIES;

    for (let attempt = 0; attempt < 100; attempt++) {
      let candidate = pool[Math.floor(rng() * pool.length)];
      if (isPlzCity) {
        const fakePlz = String(10000 + Math.floor(rng() * 89000));
        candidate = `${fakePlz} ${candidate}`;
      }
      if (!isCollision(candidate, usedPseudonyms, sourceTextLower)) {
        usedPseudonyms.add(candidate.toLowerCase());
        return candidate;
      }
    }
    const fallback = `Location ${usedPseudonyms.size + 1}`;
    usedPseudonyms.add(fallback.toLowerCase());
    return fallback;
  }

  if (category === 'EMAIL') {
    for (let attempt = 0; attempt < 100; attempt++) {
      const first = ALL_FIRST_NAMES[Math.floor(rng() * ALL_FIRST_NAMES.length)].toLowerCase();
      const last = LAST_NAMES[Math.floor(rng() * LAST_NAMES.length)].toLowerCase();
      const domain = EMAIL_DOMAINS[Math.floor(rng() * EMAIL_DOMAINS.length)];
      const candidate = `${first}.${last}@${domain}`;
      if (!isCollision(candidate, usedPseudonyms, sourceTextLower)) {
        usedPseudonyms.add(candidate.toLowerCase());
        return candidate;
      }
    }
    const fallback = `user${usedPseudonyms.size + 1}@example.org`;
    usedPseudonyms.add(fallback.toLowerCase());
    return fallback;
  }

  if (category === 'PHONE') {
    const isGerman =
      canonicalText.trim().startsWith('+49') ||
      canonicalText.trim().startsWith('0049') ||
      canonicalText.trim().startsWith('0');
    for (let attempt = 0; attempt < 100; attempt++) {
      const digits4 = String(1000 + Math.floor(rng() * 9000));
      const digits3 = String(100 + Math.floor(rng() * 900));
      const candidate = isGerman
        ? `+49 30 23125${digits3}`
        : `+1 555-01${digits4.slice(0, 2)}-${digits4}`;
      if (!isCollision(candidate, usedPseudonyms, sourceTextLower)) {
        usedPseudonyms.add(candidate.toLowerCase());
        return candidate;
      }
    }
    return '+1 555-0100';
  }

  return '';
}

/**
 * When a PERSON entity has canonical "Mara Stein" and pseudonym "Clara Brenner",
 * preserve partial-name references:
 * - "Mara Stein" -> "Clara Brenner"
 * - "Mara" -> "Clara"
 * - "Stein" -> "Brenner"
 */
export function adaptPersonPseudonym(
  occurrenceText: string,
  canonicalText: string,
  entityPseudonym: string
): string {
  const occWords = occurrenceText.trim().split(/\s+/).filter(Boolean);
  const canonWords = canonicalText.trim().split(/\s+/).filter(Boolean);
  const pseudoWords = entityPseudonym.trim().split(/\s+/).filter(Boolean);

  if (occWords.length === 1 && canonWords.length >= 2 && pseudoWords.length >= 2) {
    const occLower = occWords[0].toLowerCase().replace(/[.,;:!?'"()]+$/g, '');
    const firstLower = canonWords[0].toLowerCase();
    const lastLower = canonWords[canonWords.length - 1].toLowerCase();
    if (occLower === firstLower) {
      return pseudoWords[0];
    }
    if (occLower === lastLower) {
      return pseudoWords[pseudoWords.length - 1];
    }
  }
  return entityPseudonym;
}
