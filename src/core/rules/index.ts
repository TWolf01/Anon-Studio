import type { RawDetection } from '../types';
import { detectDates } from './dateRules';
import { detectGenderAndPronouns } from './genderRules';
import { detectOrgsLocationsAndTitledNames } from './orgLocationRules';
import { detectStructuredPii } from './structuredRules';

const STOP_NAME_TOKENS = new Set([
  'The',
  'And',
  'For',
  'May',
  'March',
  'April',
  'June',
  'July',
  'Der',
  'Die',
  'Das',
  'Ein',
  'Eine',
  'Herr',
  'Frau',
  'Dr',
  'Prof',
]);

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Propagate already-detected full person names (e.g. "Elena Rostova", "Katharina Müller")
 * to catch repeated standalone first/last-name occurrences ("Elena", "Müller") in the same text.
 */
function propagateKnownPersonNames(text: string, base: RawDetection[]): RawDetection[] {
  const personTokens = new Set<string>();
  for (const d of base) {
    if (d.category !== 'PERSON') continue;
    const words = d.text.trim().split(/\s+/);
    if (words.length >= 2) {
      personTokens.add(d.text.trim());
      for (const w of words) {
        if (w.length >= 3 && /^\p{Lu}\p{Ll}+$/u.test(w) && !STOP_NAME_TOKENS.has(w)) {
          personTokens.add(w);
        }
      }
    }
  }

  if (personTokens.size === 0) return [];

  const extras: RawDetection[] = [];
  for (const token of personTokens) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(token)}(?![\\p{L}\\p{N}])`, 'gu');
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      extras.push({
        category: 'PERSON',
        text: m[0],
        start: m.index,
        end: m.index + m[0].length,
        source: 'rule',
        detector: 'rule:name-repeat',
        confidence: 0.84,
      });
    }
  }
  return extras;
}

export function runRuleDetectors(text: string): RawDetection[] {
  if (!text) return [];
  const base = [
    ...detectStructuredPii(text),
    ...detectDates(text),
    ...detectGenderAndPronouns(text),
    ...detectOrgsLocationsAndTitledNames(text),
  ];
  const repeatedNames = propagateKnownPersonNames(text, base);
  return [...base, ...repeatedNames];
}
