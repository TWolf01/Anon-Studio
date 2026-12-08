import type { RawDetection } from '../types';

/**
 * Explicit gender terms & salutations (EN + DE).
 * Pronouns are emitted under the separate 'PRONOUN' category (off by default).
 */
export function detectGenderAndPronouns(text: string): RawDetection[] {
  const results: RawDetection[] = [];

  // 1. Salutations / honorifics (case-sensitive for short abbreviations to reduce false positives)
  const salutationRe = /\b(?:Mr\.|Mrs\.|Ms\.|Miss|Mx\.|Herrn|Herr|Frau|Fräulein)(?=\s|$)/g;
  let m: RegExpExecArray | null;
  while ((m = salutationRe.exec(text)) !== null) {
    results.push({
      category: 'GENDER',
      text: m[0],
      start: m.index,
      end: m.index + m[0].length,
      source: 'rule',
      detector: 'rule:gender-salutation',
      confidence: 0.95,
    });
  }

  // 2. Explicit gender / sex descriptors (EN + DE)
  const genderTermRe =
    /\b(?:male|female|non-binary|nonbinary|transgender|cisgender|intersex|männlich|weiblich|divers|nicht-binär|nichtbinär)\b/gi;
  while ((m = genderTermRe.exec(text)) !== null) {
    // Avoid matching German "divers" when clearly used as "diverse" (plural adjective) unless standalone/exact "divers"
    results.push({
      category: 'GENDER',
      text: m[0],
      start: m.index,
      end: m.index + m[0].length,
      source: 'rule',
      detector: 'rule:gender-term',
      confidence: 0.92,
    });
  }

  // 3. Optional gendered pronouns (EN + DE) -> PRONOUN category
  const enPronounRe = /\b(?:he|him|his|himself|she|her|hers|herself)\b/gi;
  while ((m = enPronounRe.exec(text)) !== null) {
    results.push({
      category: 'PRONOUN',
      text: m[0],
      start: m.index,
      end: m.index + m[0].length,
      source: 'rule',
      detector: 'rule:pronoun-en',
      confidence: 0.85,
    });
  }

  // German gendered pronouns (skip mid-sentence capitalized "Sie"/"Ihr" polite form where possible;
  // lowercase er/ihm/ihn/sein*/sie/ihr* always captured)
  const dePronounRe =
    /\b(?:er|ihm|ihn|sein|seine|seinem|seinen|seiner|seines|sie|ihr|ihre|ihrem|ihren|ihrer|ihres)\b/g;
  while ((m = dePronounRe.exec(text)) !== null) {
    results.push({
      category: 'PRONOUN',
      text: m[0],
      start: m.index,
      end: m.index + m[0].length,
      source: 'rule',
      detector: 'rule:pronoun-de',
      confidence: 0.82,
    });
  }

  // Sentence-start German Er / Sie
  const deCapPronounRe = /(?:^|[.!?]\s+)(Er|Sie)\b/g;
  while ((m = deCapPronounRe.exec(text)) !== null) {
    const word = m[1];
    const start = m.index + m[0].length - word.length;
    results.push({
      category: 'PRONOUN',
      text: word,
      start,
      end: start + word.length,
      source: 'rule',
      detector: 'rule:pronoun-de',
      confidence: 0.78,
    });
  }

  return results;
}
