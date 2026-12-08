import { describe, expect, it } from 'vitest';
import { renderAnonymization } from '../src/core/anonymizer';
import { createDefaultCategorySettings } from '../src/core/categories';
import { buildEntitiesForFindings } from '../src/core/entities';
import {
  clampSpanToJsonValue,
  detectJsonKeyHintedPii,
  packJsonValuesForScanning,
  parseJsonValueSpans,
} from '../src/core/jsonSupport';
import { mergeDetections } from '../src/core/mergeFindings';
import { runRuleDetectors } from '../src/core/rules';
import { DEMO_SAMPLES } from '../src/core/samples';
import type { AnonymizationMode, RawDetection } from '../src/core/types';

function anonymizeJson(source: string, mode: AnonymizationMode) {
  const parsed = parseJsonValueSpans(source);
  expect(parsed.isValidJson).toBe(true);

  const { packedText, projectDetection } = packJsonValuesForScanning(parsed.valueSpans);
  const packedRules = runRuleDetectors(packedText)
    .map((d) => projectDetection(d, source))
    .filter((d): d is RawDetection => d !== null);
  const keyHints = detectJsonKeyHintedPii(source, parsed.valueSpans);
  const merged = mergeDetections(source, 'json-doc', [...packedRules, ...keyHints]);
  const { findings, entities } = buildEntitiesForFindings(merged, source, 42);

  return renderAnonymization(
    source,
    findings,
    entities,
    {
      globalMode: mode,
      dateShiftDays: 14,
      numberedLabels: false,
      categorySettings: createDefaultCategorySettings(),
    },
    { jsonEscape: true }
  );
}

describe('jsonSupport', () => {
  it('returns isValidJson=false for plain text or broken JSON', () => {
    expect(parseJsonValueSpans('Hello Elena Rostova').isValidJson).toBe(false);
    expect(parseJsonValueSpans('{ "broken": ').isValidJson).toBe(false);
  });

  it('protects ALL object keys (even PII-looking keys) and produces valid JSON across all 3 modes', () => {
    const trickyJson = JSON.stringify(
      {
        'elena.rostova@example.com': 'elena.rostova@example.com',
        '2024-03-14': '2024-03-14',
        firstName: 'Katharina',
        company: 'AetherWorks',
        gender: 'female',
        status: 'active',
        nested: {
          iban: 'DE89 3704 0044 0532 0130 00',
          note: 'Ms. Elena Rostova said "call +49 30 23125678 on 14.03.2024"',
        },
      },
      null,
      2
    );

    for (const mode of ['label', 'remove', 'pseudonymize'] as const) {
      const { outputText } = anonymizeJson(trickyJson, mode);
      const parsedOut = JSON.parse(outputText) as Record<string, unknown>;

      // Exact schema keys MUST remain untouched!
      expect(Object.keys(parsedOut)).toEqual([
        'elena.rostova@example.com',
        '2024-03-14',
        'firstName',
        'company',
        'gender',
        'status',
        'nested',
      ]);

      // Non-PII value untouched
      expect(parsedOut.status).toBe('active');

      // PII values must be anonymized
      expect(parsedOut['elena.rostova@example.com']).not.toBe('elena.rostova@example.com');
      expect(parsedOut['2024-03-14']).not.toBe('2024-03-14');
      expect(parsedOut.firstName).not.toBe('Katharina');
      expect(parsedOut.company).not.toBe('AetherWorks');
      expect(parsedOut.gender).not.toBe('female');

      const nested = parsedOut.nested as Record<string, string>;
      expect(nested.iban).not.toContain('DE89');
      expect(nested.note).not.toContain('Elena Rostova');
      expect(nested.note).not.toContain('23125678');
      expect(nested.note).not.toContain('14.03.2024');
      // Escaped quotes inside note survive validly
      expect(nested.note).toContain('"call ');
    }
  });

  it('escapes custom replacements containing quotes/newlines so JSON never breaks', () => {
    const src = '{\n  "fullName": "Elena Rostova"\n}';
    const parsed = parseJsonValueSpans(src);
    const hints = detectJsonKeyHintedPii(src, parsed.valueSpans);
    const merged = mergeDetections(src, 'j', hints);
    merged[0].customReplacement = 'O\'Connor "Alias"\nLine 2';
    const { findings, entities } = buildEntitiesForFindings(merged, src, 7);

    const { outputText } = renderAnonymization(
      src,
      findings,
      entities,
      {
        globalMode: 'pseudonymize',
        dateShiftDays: 10,
        numberedLabels: false,
        categorySettings: createDefaultCategorySettings(),
      },
      { jsonEscape: true }
    );

    const out = JSON.parse(outputText) as { fullName: string };
    expect(out.fullName).toBe('O\'Connor "Alias"\nLine 2');
  });

  it('blocks manual selection on JSON keys while allowing selections inside values', () => {
    const src = '{"secretKey": "hidden value"}';
    const parsed = parseJsonValueSpans(src);
    const keyStart = src.indexOf('secretKey');
    const valStart = src.indexOf('hidden');

    expect(clampSpanToJsonValue(keyStart, keyStart + 9, parsed.valueSpans)).toBeNull();
    expect(clampSpanToJsonValue(valStart, valStart + 6, parsed.valueSpans)).toEqual({
      start: valStart,
      end: valStart + 6,
    });
  });

  it('anonymizes the built-in JSON demo sample into strictly valid JSON in all modes', () => {
    const jsonSample = DEMO_SAMPLES.find((s) => s.id === 'json-user-profile')!;
    expect(jsonSample).toBeDefined();

    for (const mode of ['label', 'remove', 'pseudonymize'] as const) {
      const { outputText } = anonymizeJson(jsonSample.content, mode);
      const parsedOut = JSON.parse(outputText) as {
        schemaVersion: number;
        recordType: string;
        patient: Record<string, unknown>;
        contacts: Array<Record<string, string>>;
        notes: string;
      };
      expect(parsedOut.schemaVersion).toBe(2);
      expect(parsedOut.recordType).toBe('patient_intake');
      expect(parsedOut.patient.fullName).not.toBe('Elena Rostova');
      expect(parsedOut.patient.company).not.toBe('AetherWorks');
      expect(parsedOut.contacts[0].role).toBe('referring_physician');
      expect(parsedOut.contacts[0].name).not.toBe('Tobias König');
      expect(parsedOut.notes).not.toContain('Elena Rostova');
      expect(parsedOut.notes).not.toContain('14.03.2024');
    }
  });
});
