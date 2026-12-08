import { describe, expect, it } from 'vitest';
import { renderAnonymization } from '../src/core/anonymizer';
import { createDefaultCategorySettings } from '../src/core/categories';
import { buildEntitiesForFindings } from '../src/core/entities';
import {
  clampSpanToStructuredValue,
  detectStructuredFieldHints,
  packStructuredValuesForScanning,
  parseStructuredDocument,
  validateStructuredOutput,
} from '../src/core/formats';
import { mergeDetections } from '../src/core/mergeFindings';
import { runRuleDetectors } from '../src/core/rules';
import { DEMO_SAMPLES } from '../src/core/samples';
import type { AnonymizationMode, RawDetection } from '../src/core/types';

function anonymizeStructured(source: string, mode: AnonymizationMode, filename?: string) {
  const doc = parseStructuredDocument(source, filename);
  const { packedText, projectDetection } = packStructuredValuesForScanning(doc.valueSpans);
  const packedRules = runRuleDetectors(packedText)
    .map((d) => projectDetection(d, source))
    .filter((d): d is RawDetection => d !== null);
  const hints = detectStructuredFieldHints(source, doc);
  const merged = mergeDetections(source, 'doc-struct', [...packedRules, ...hints]);
  const { findings, entities } = buildEntitiesForFindings(merged, source, 42);

  const rendered = renderAnonymization(
    source,
    findings,
    entities,
    {
      globalMode: mode,
      dateShiftDays: 14,
      numberedLabels: false,
      categorySettings: createDefaultCategorySettings(),
    },
    { structuredDoc: doc }
  );
  return { doc, findings, entities, rendered };
}

describe('structured formats (XML, YAML, CSV, Plain)', () => {
  it('accurately detects plain text vs JSON, XML, YAML, and CSV without false positives', () => {
    const en = DEMO_SAMPLES.find((s) => s.id === 'en-case-note')!;
    const de = DEMO_SAMPLES.find((s) => s.id === 'de-journalist-transcript')!;
    const json = DEMO_SAMPLES.find((s) => s.id === 'json-user-profile')!;
    const xml = DEMO_SAMPLES.find((s) => s.id === 'xml-patient-record')!;
    const yaml = DEMO_SAMPLES.find((s) => s.id === 'yaml-hr-profile')!;
    const csv = DEMO_SAMPLES.find((s) => s.id === 'csv-contact-table')!;

    expect(parseStructuredDocument(en.content).format).toBe('plain');
    expect(parseStructuredDocument(de.content).format).toBe('plain');
    expect(parseStructuredDocument(json.content).format).toBe('json');
    expect(parseStructuredDocument(xml.content).format).toBe('xml');
    expect(parseStructuredDocument(yaml.content).format).toBe('yaml');
    expect(parseStructuredDocument(csv.content).format).toBe('csv');
  });

  it('XML: preserves tags & attribute names, anonymizes text/attrs across all 3 modes, and escapes XML special chars', () => {
    const xmlSample = DEMO_SAMPLES.find((s) => s.id === 'xml-patient-record')!;

    for (const mode of ['label', 'remove', 'pseudonymize'] as const) {
      const { doc, rendered } = anonymizeStructured(xmlSample.content, mode, xmlSample.filename);
      expect(doc.format).toBe('xml');
      expect(validateStructuredOutput(rendered.outputText, doc)).toBe(true);

      // Tags and attribute names stay untouched
      expect(rendered.outputText).toContain('<intakeRecord version="1.0" status="verified">');
      expect(rendered.outputText).toContain('<fullName>');
      expect(rendered.outputText).toContain('</fullName>');
      expect(rendered.outputText).toContain('email="');
      expect(rendered.outputText).toContain('gender="');

      // PII values removed/replaced
      expect(rendered.outputText).not.toContain('Elena Rostova');
      expect(rendered.outputText).not.toContain('elena.rostova@northbridge-example.com');
      expect(rendered.outputText).not.toContain('DE89 3704 0044 0532 0130 00');
      expect(rendered.outputText).not.toContain('AetherWorks');
      expect(rendered.outputText).not.toContain('1991-08-22');
      expect(rendered.outputText).not.toContain('14.03.2024');
    }

    // Custom replacement with XML special chars must be escaped cleanly
    const simpleXml = '<root><fullName>Elena Rostova</fullName></root>';
    const doc = parseStructuredDocument(simpleXml, 'test.xml');
    const hints = detectStructuredFieldHints(simpleXml, doc);
    const merged = mergeDetections(simpleXml, 'x', hints);
    merged[0].customReplacement = 'A & B <test>';
    const { findings, entities } = buildEntitiesForFindings(merged, simpleXml, 7);
    const out = renderAnonymization(
      simpleXml,
      findings,
      entities,
      {
        globalMode: 'pseudonymize',
        dateShiftDays: 10,
        numberedLabels: false,
        categorySettings: createDefaultCategorySettings(),
      },
      { structuredDoc: doc }
    );
    expect(out.outputText).toBe('<root><fullName>A &amp; B &lt;test&gt;</fullName></root>');
    expect(validateStructuredOutput(out.outputText, doc)).toBe(true);

    // Manual selection on XML tag name must be rejected
    const tagStart = simpleXml.indexOf('fullName');
    expect(clampSpanToStructuredValue(tagStart, tagStart + 8, doc.valueSpans)).toBeNull();
  });

  it('YAML: preserves mapping keys, comments & indentation across all 3 modes and quotes [TAG]/"" safely', () => {
    const yamlSample = DEMO_SAMPLES.find((s) => s.id === 'yaml-hr-profile')!;

    for (const mode of ['label', 'remove', 'pseudonymize'] as const) {
      const { doc, rendered } = anonymizeStructured(yamlSample.content, mode, yamlSample.filename);
      expect(doc.format).toBe('yaml');
      expect(validateStructuredOutput(rendered.outputText, doc)).toBe(true);

      // Keys, comments, and non-PII fields preserved
      expect(rendered.outputText).toContain('# HR Case Export (keys & comments protected)');
      expect(rendered.outputText).toContain('schema_version: 1');
      expect(rendered.outputText).toContain('record_type: employee_case');
      expect(rendered.outputText).toContain('role: legal_counsel');
      expect(rendered.outputText).toContain('full_name:');
      expect(rendered.outputText).toContain('birth_date:');

      // PII values anonymized
      expect(rendered.outputText).not.toContain('Katharina Müller');
      expect(rendered.outputText).not.toContain('k.mueller@nordstern-beispiel.de');
      expect(rendered.outputText).not.toContain('DE89 3704 0044 0532 0130 00');
      expect(rendered.outputText).not.toContain('1988-11-03');
      expect(rendered.outputText).not.toContain('14.03.2024');
    }

    // Label mode must quote unquoted [NAME] so YAML keeps it a string (not a YAML array!)
    const { rendered: labeled } = anonymizeStructured(
      yamlSample.content,
      'label',
      yamlSample.filename
    );
    expect(labeled.outputText).toContain('full_name: "[NAME]"');

    // Remove mode uses "" for emptied plain YAML scalars
    const { rendered: removed } = anonymizeStructured(
      yamlSample.content,
      'remove',
      yamlSample.filename
    );
    expect(removed.outputText).toContain('full_name: ""');

    // Manual selection on YAML key must be rejected
    const doc = parseStructuredDocument(yamlSample.content, yamlSample.filename);
    const keyIdx = yamlSample.content.indexOf('record_type');
    expect(clampSpanToStructuredValue(keyIdx, keyIdx + 11, doc.valueSpans)).toBeNull();
  });

  it('CSV: preserves headers & exact column count for both comma and semicolon CSVs across all 3 modes', () => {
    const csvSample = DEMO_SAMPLES.find((s) => s.id === 'csv-contact-table')!;

    for (const mode of ['label', 'remove', 'pseudonymize'] as const) {
      const { doc, rendered } = anonymizeStructured(csvSample.content, mode, csvSample.filename);
      expect(doc.format).toBe('csv');
      expect(doc.csvMeta?.delimiter).toBe(',');
      expect(doc.csvMeta?.columnCount).toBe(9);
      expect(validateStructuredOutput(rendered.outputText, doc)).toBe(true);

      // Header row untouched
      expect(rendered.outputText.split('\n')[0]).toBe(
        'record_id,full_name,gender,birth_date,email,phone,company,city,notes'
      );
      // Record IDs preserved
      expect(rendered.outputText).toContain('\n1001,');
      expect(rendered.outputText).toContain('\n1002,');
      expect(rendered.outputText).toContain('\n1003,');

      // PII gone
      expect(rendered.outputText).not.toContain('Elena Rostova');
      expect(rendered.outputText).not.toContain('Katharina Müller');
      expect(rendered.outputText).not.toContain('Tobias König');
      expect(rendered.outputText).not.toContain('DE89 3704 0044 0532 0130 00');
      expect(rendered.outputText).not.toContain('1991-08-22');
    }

    // German semicolon CSV + custom replacement containing semicolon stays column-consistent
    const deCsv = 'id;vorname;stadt\n1;Katharina;Berlin\n2;Tobias;München';
    const doc = parseStructuredDocument(deCsv, 'kunden.csv');
    expect(doc.format).toBe('csv');
    expect(doc.csvMeta?.delimiter).toBe(';');
    const hints = detectStructuredFieldHints(deCsv, doc);
    const merged = mergeDetections(deCsv, 'c', hints);
    merged[0].customReplacement = 'Müller; Test';
    const { findings, entities } = buildEntitiesForFindings(merged, deCsv, 5);
    const out = renderAnonymization(
      deCsv,
      findings,
      entities,
      {
        globalMode: 'pseudonymize',
        dateShiftDays: 10,
        numberedLabels: false,
        categorySettings: createDefaultCategorySettings(),
      },
      { structuredDoc: doc }
    );
    expect(out.outputText).toContain('"Müller; Test"');
    expect(validateStructuredOutput(out.outputText, doc)).toBe(true);

    // Manual selection on CSV header row must be rejected
    expect(clampSpanToStructuredValue(3, 10, doc.valueSpans)).toBeNull();
  });
});
