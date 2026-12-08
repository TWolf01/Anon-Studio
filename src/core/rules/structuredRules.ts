import type { RawDetection } from '../types';

/**
 * ISO 7064 Mod 97-10 IBAN checksum validation.
 */
export function isValidIban(raw: string): boolean {
  const cleaned = raw.replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(cleaned)) return false;

  // Check known lengths for common European countries
  const countryLengths: Record<string, number> = {
    DE: 22,
    AT: 20,
    CH: 21,
    FR: 27,
    GB: 22,
    NL: 18,
    BE: 16,
    ES: 24,
    IT: 27,
    PL: 28,
    LU: 20,
    DK: 18,
    SE: 24,
    NO: 15,
    FI: 18,
    IE: 22,
    PT: 25,
  };
  const cc = cleaned.slice(0, 2);
  if (countryLengths[cc] && cleaned.length !== countryLengths[cc]) {
    return false;
  }

  const rearranged = cleaned.slice(4) + cleaned.slice(0, 4);
  let remainder = 0;
  for (let i = 0; i < rearranged.length; i++) {
    const ch = rearranged.charCodeAt(i);
    if (ch >= 48 && ch <= 57) {
      remainder = (remainder * 10 + (ch - 48)) % 97;
    } else if (ch >= 65 && ch <= 90) {
      const val = ch - 55; // A=10..Z=35
      remainder = (remainder * 100 + val) % 97;
    } else {
      return false;
    }
  }
  return remainder === 1;
}

/**
 * Luhn checksum validation for credit/debit cards.
 */
export function isValidLuhn(raw: string): boolean {
  const digits = raw.replace(/[\s-]+/g, '');
  if (!/^\d{13,19}$/.test(digits)) return false;
  let sum = 0;
  let doubleNext = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (doubleNext) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    doubleNext = !doubleNext;
  }
  return sum % 10 === 0;
}

export function detectStructuredPii(text: string): RawDetection[] {
  const results: RawDetection[] = [];

  // 1. Email addresses
  const emailRe = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}\b/g;
  let m: RegExpExecArray | null;
  while ((m = emailRe.exec(text)) !== null) {
    results.push({
      category: 'EMAIL',
      text: m[0],
      start: m.index,
      end: m.index + m[0].length,
      source: 'rule',
      detector: 'rule:email',
      confidence: 0.99,
    });
  }

  // 2. IBAN (with ISO 7064 mod-97 check)
  const ibanRe = /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,4})?\b/g;
  while ((m = ibanRe.exec(text)) !== null) {
    if (isValidIban(m[0])) {
      results.push({
        category: 'IBAN',
        text: m[0],
        start: m.index,
        end: m.index + m[0].length,
        source: 'rule',
        detector: 'rule:iban',
        confidence: 0.99,
      });
    }
  }

  // 3. Phone numbers (EN/DE/International)
  // Matches formats like +49 30 12345678, +49 (0) 171 1234567, 0171-1234567, (555) 234-5678, +1-202-555-0199
  const phoneRe =
    /(?:(?:\+|00)\d{1,3}[\s.-]?(?:\(0\)[\s.-]?)?(?:\(?\d{1,5}\)?[\s./-]?){2,5}\d{2,5})|(?:\(\d{3}\)[\s.-]?\d{3}[\s.-]?\d{4})|(?:\b0\d{2,4}[\s/-]\d{3,4}[\s/-]?\d{2,5}\b)|(?:\b\d{3}-\d{3}-\d{4}\b)/g;
  while ((m = phoneRe.exec(text)) !== null) {
    const raw = m[0].trim();
    const digitsOnly = raw.replace(/\D/g, '');
    // Reject short numbers or pure 8-digit dates
    if (digitsOnly.length < 7 || digitsOnly.length > 15) continue;
    if (/^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/.test(raw)) continue;
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) continue;
    const startOffset = m.index + m[0].indexOf(raw);
    results.push({
      category: 'PHONE',
      text: raw,
      start: startOffset,
      end: startOffset + raw.length,
      source: 'rule',
      detector: 'rule:phone',
      confidence: 0.94,
    });
  }

  // 3b. Context-cued phone numbers (catches spoken/ASR or unformatted digit runs right after
  // explicit EN/DE phone cues like "my phone number is 52834", "my number is 55501477729", "Tel: 03012345")
  const contextPhoneRe =
    /(?:(?:phone|tel(?:ephone)?|mobile|cell|telefon|handy|rufnummer)(?:[ \t]+number)?|(?:my|your|her|his|their|our|meine|ihre)[ \t]+(?:number|nummer))[ \t]*(?::|is|ist|lautet)?[ \t]+(\+?\d[\d \t().-]{3,18}\d)(?=$|[\s,.;:!?()[\]"'])/gi;
  while ((m = contextPhoneRe.exec(text)) !== null) {
    const raw = m[1].trim();
    const digitsOnly = raw.replace(/\D/g, '');
    if (digitsOnly.length < 5 || digitsOnly.length > 15) continue;
    const startOffset = m.index + m[0].lastIndexOf(raw);
    results.push({
      category: 'PHONE',
      text: raw,
      start: startOffset,
      end: startOffset + raw.length,
      source: 'rule',
      detector: 'rule:phone-context',
      confidence: 0.95,
    });
  }

  // 4. Credit card numbers (Luhn validated)
  const ccRe = /\b(?:\d{4}[\s-]?){3}\d{3,4}\b/g;
  while ((m = ccRe.exec(text)) !== null) {
    if (isValidLuhn(m[0])) {
      results.push({
        category: 'ID_NUMBER',
        text: m[0],
        start: m.index,
        end: m.index + m[0].length,
        source: 'rule',
        detector: 'rule:credit-card',
        confidence: 0.97,
      });
    }
  }

  // 5. US SSN
  const ssnRe = /\b(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/g;
  while ((m = ssnRe.exec(text)) !== null) {
    results.push({
      category: 'ID_NUMBER',
      text: m[0],
      start: m.index,
      end: m.index + m[0].length,
      source: 'rule',
      detector: 'rule:ssn',
      confidence: 0.96,
    });
  }

  // 6. Context-prefixed German/English IDs (Steuer-ID, Personalausweis, Passport, Sozialversicherungsnummer)
  // Uses [ \t] instead of \s so IDs never span across line breaks into the next line's text.
  const contextIdRe =
    /(?:Steuer-?ID|Steueridentifikationsnummer|Personalausweis(?:nummer)?|Ausweis-?Nr\.?|Passport(?:\s+No\.?|\s+Number)?|Sozialversicherungsnummer|Patient(?:en)?-?ID|Fallnummer|Case[ \t]+ID)[: \t#]+([A-Z0-9][A-Z0-9 \t-]{4,20}[A-Z0-9])/gi;
  while ((m = contextIdRe.exec(text)) !== null) {
    const idValue = m[1].trim();
    if (!/\d/.test(idValue)) continue;
    const valOffset = m.index + m[0].lastIndexOf(idValue);
    results.push({
      category: 'ID_NUMBER',
      text: idValue,
      start: valOffset,
      end: valOffset + idValue.length,
      source: 'rule',
      detector: 'rule:context-id',
      confidence: 0.93,
    });
  }

  return results;
}
