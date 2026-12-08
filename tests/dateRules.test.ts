import { describe, expect, it } from 'vitest';
import { detectDates, parseDateString, shiftDateString } from '../src/core/rules/dateRules';

describe('dateRules', () => {
  it('parses and shifts ISO, German dot, and named EN/DE dates while preserving format', () => {
    expect(shiftDateString('2024-03-14', 10)).toBe('2024-03-24');
    expect(shiftDateString('14.03.2024', 20)).toBe('03.04.2024');
    expect(shiftDateString('14. März 2024', 18)).toBe('1. April 2024');
    expect(shiftDateString('March 14, 2024', 10)).toBe('March 24, 2024');
    expect(shiftDateString('March 1st, 2024', 2)).toBe('March 3rd, 2024');
    expect(shiftDateString('14 March 2024', -14)).toBe('29 February 2024'); // leap year 2024!
  });

  it('preserves exact relative interval between shifted dates', () => {
    const d1 = parseDateString(shiftDateString('2024-03-14', 127))!;
    const d2 = parseDateString(shiftDateString('2024-04-02', 127))!;
    const ms1 = Date.UTC(d1.year, d1.month - 1, d1.day);
    const ms2 = Date.UTC(d2.year, d2.month - 1, d2.day);
    expect((ms2 - ms1) / (1000 * 60 * 60 * 24)).toBe(19);
  });

  it('detects dates across mixed EN/DE prose and skips invalid calendar dates', () => {
    const text = 'Termin: 14.03.2024, Follow-up: March 28, 2024, ISO: 2024-05-01, Invalid: 31.02.2024.';
    const found = detectDates(text).map((d) => d.text);
    expect(found).toContain('14.03.2024');
    expect(found).toContain('March 28, 2024');
    expect(found).toContain('2024-05-01');
    expect(found).not.toContain('31.02.2024');
  });
});
