import { describe, expect, it } from 'vitest';
import { mapTokenPredictionsToDetections } from '../src/core/ml/labelMapper';
import { runRuleDetectors } from '../src/core/rules';
import { isValidIban, isValidLuhn } from '../src/core/rules/structuredRules';

describe('structured & EN/DE rules', () => {
  it('validates IBAN mod-97 checksums accurately', () => {
    expect(isValidIban('DE89 3704 0044 0532 0130 00')).toBe(true);
    expect(isValidIban('DE89370400440532013000')).toBe(true);
    expect(isValidIban('DE89 3704 0044 0532 0130 01')).toBe(false);
    expect(isValidIban('DE00 1234 5678')).toBe(false);
  });

  it('validates Luhn checksums', () => {
    expect(isValidLuhn('4532 0151 1283 0366')).toBe(true);
    expect(isValidLuhn('4532 0151 1283 0367')).toBe(false);
  });

  it('detects emails, phones, IBANs, explicit gender terms, optional pronouns, orgs and addresses', () => {
    const text =
      'Frau Dr. Katharina Müller (weiblich) arbeitet bei Nordstern Medien GmbH, Friedrichstraße 124, 10117 Berlin. ' +
      'Kontakt: k.mueller@example.de, +49 30 23125678, IBAN DE89 3704 0044 0532 0130 00. Sie bestätigte es.';

    const detections = runRuleDetectors(text);
    const byCat = (cat: string) => detections.filter((d) => d.category === cat).map((d) => d.text);

    expect(byCat('EMAIL')).toContain('k.mueller@example.de');
    expect(byCat('IBAN')).toContain('DE89 3704 0044 0532 0130 00');
    expect(byCat('PHONE')).toContain('+49 30 23125678');
    expect(byCat('GENDER')).toContain('Frau');
    expect(byCat('GENDER')).toContain('weiblich');
    expect(byCat('PRONOUN')).toContain('Sie');
    expect(byCat('ORGANIZATION')).toContain('Nordstern Medien GmbH');
    expect(byCat('LOCATION')).toContain('Friedrichstraße 124');
    expect(byCat('LOCATION')).toContain('10117 Berlin');
    expect(byCat('PERSON')).toContain('Katharina Müller');
  });

  it('handles accented institution names, Inc. suffixes, and repeated standalone person mentions', () => {
    const text =
      'Ms. Elena Rostova left Northbridge Robotics Inc. to visit Klinikum Charité. Later, Elena spoke with Rostova.';
    const detections = runRuleDetectors(text);
    const byCat = (cat: string) => detections.filter((d) => d.category === cat).map((d) => d.text);

    expect(byCat('ORGANIZATION')).toContain('Northbridge Robotics Inc.');
    expect(byCat('ORGANIZATION')).toContain('Klinikum Charité');
    expect(byCat('PERSON')).toContain('Elena Rostova');
    expect(byCat('PERSON')).toContain('Elena');
    expect(byCat('PERSON')).toContain('Rostova');
  });

  it('captures apartment suffixes, context-cued phone numbers, and rejects lowercase field nouns as ML PERSON', () => {
    const text =
      'My phone number is 52834 and my number is 55501477729. Send mail to 819 Oak Ave, Apt 4B.';
    const detections = runRuleDetectors(text);
    const byCat = (cat: string) => detections.filter((d) => d.category === cat).map((d) => d.text);

    expect(byCat('PHONE')).toContain('52834');
    expect(byCat('PHONE')).toContain('55501477729');
    expect(byCat('LOCATION')).toContain('819 Oak Ave, Apt 4B');

    const mlOut = mapTokenPredictionsToDetections(
      'and my number is 55501477729',
      0,
      [{ entity: 'B-SURNAME', score: 0.91, index: 3, word: '▁number', start: 7, end: 13 }],
      'ml:test'
    );
    expect(mlOut.length).toBe(0);
  });
});
