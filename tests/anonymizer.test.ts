import { describe, expect, it } from 'vitest';
import { formatReceiptText, renderAnonymization } from '../src/core/anonymizer';
import { createDefaultCategorySettings } from '../src/core/categories';
import { buildEntitiesForFindings, mergeEntities, splitFindingToNewEntity } from '../src/core/entities';
import { mergeDetections } from '../src/core/mergeFindings';
import type { AnonymizationConfig, RawDetection } from '../src/core/types';

function makeConfig(overrides?: Partial<AnonymizationConfig>): AnonymizationConfig {
  return {
    globalMode: 'pseudonymize',
    dateShiftDays: 10,
    numberedLabels: false,
    categorySettings: createDefaultCategorySettings(),
    ...overrides,
  };
}

describe('anonymizer & entities', () => {
  const sample = 'Ms. Elena Rostova met on 2024-03-14.\r\nElena confirmed she left on 2024-03-20.';
  const raw: RawDetection[] = [
    { category: 'GENDER', text: 'Ms.', start: 0, end: 3, source: 'rule', detector: 'rule:gender', confidence: 0.95 },
    { category: 'PERSON', text: 'Elena Rostova', start: 4, end: 17, source: 'ml', detector: 'ml:test', confidence: 0.98 },
    { category: 'DATE', text: '2024-03-14', start: 25, end: 35, source: 'rule', detector: 'rule:date', confidence: 0.98 },
    { category: 'PERSON', text: 'Elena', start: 38, end: 43, source: 'ml', detector: 'ml:test', confidence: 0.95 },
    { category: 'PRONOUN', text: 'she', start: 54, end: 57, source: 'rule', detector: 'rule:pronoun', confidence: 0.85 },
    { category: 'DATE', text: '2024-03-20', start: 66, end: 76, source: 'rule', detector: 'rule:date', confidence: 0.98 },
  ];

  it('pseudonymizes consistently across full and partial name mentions, shifts dates, and respects disabled pronouns', () => {
    const merged = mergeDetections(sample, 'doc1', raw);
    const { findings, entities } = buildEntitiesForFindings(merged, sample, 42);
    const { outputText, receipt } = renderAnonymization(sample, findings, entities, makeConfig());

    // Original name and dates must be completely gone
    expect(outputText).not.toContain('Elena');
    expect(outputText).not.toContain('Rostova');
    expect(outputText).not.toContain('2024-03-14');
    expect(outputText).not.toContain('2024-03-20');

    // Dates shifted consistently by +10 days
    expect(outputText).toContain('2024-03-24');
    expect(outputText).toContain('2024-03-30');

    // Gender falls back to neutral [GENDER] in pseudonymize mode
    expect(outputText).toContain('[GENDER]');

    // Pronouns are disabled by default so 'she' remains untouched
    expect(outputText).toContain(' she ');

    // Preserves CRLF line endings
    expect(outputText).toContain('\r\n');

    // Partial name 'Elena' uses the first name of the entity's pseudonym
    const personEntity = entities.find((e) => e.category === 'PERSON')!;
    const [fakeFirst, fakeLast] = personEntity.pseudonym.split(' ');
    expect(outputText).toContain(`${fakeFirst} ${fakeLast}`);
    expect(outputText).toContain(`\r\n${fakeFirst} confirmed`);

    // Content-free receipt contains ZERO original PII
    const receiptText = formatReceiptText(receipt);
    expect(receiptText).not.toContain('Elena');
    expect(receiptText).not.toContain('Rostova');
    expect(receiptText).not.toContain('2024-03-14');
    expect(receipt.totalApplied).toBe(5);
  });

  it('supports Label and Remove modes plus per-category and per-finding overrides', () => {
    const merged = mergeDetections(sample, 'doc1', raw);
    const { findings, entities } = buildEntitiesForFindings(merged, sample, 42);

    const labeled = renderAnonymization(sample, findings, entities, makeConfig({ globalMode: 'label' }));
    expect(labeled.outputText).toBe(
      '[GENDER] [NAME] met on [DATE].\r\n[NAME] confirmed she left on [DATE].'
    );

    const removed = renderAnonymization(sample, findings, entities, makeConfig({ globalMode: 'remove' }));
    expect(removed.outputText).toBe('  met on .\r\n confirmed she left on .');

    // Mix: global label, override DATE to pseudonymize
    const mixedCfg = makeConfig({ globalMode: 'label' });
    mixedCfg.categorySettings.DATE.modeOverride = 'pseudonymize';
    const mixed = renderAnonymization(sample, findings, entities, mixedCfg);
    expect(mixed.outputText).toContain('[NAME]');
    expect(mixed.outputText).toContain('2024-03-24');
  });

  it('supports splitting and merging entities cleanly', () => {
    const merged = mergeDetections(sample, 'doc1', raw);
    const { findings, entities } = buildEntitiesForFindings(merged, sample, 42);
    const personFindings = findings.filter((f) => f.category === 'PERSON');
    expect(personFindings[0].entityId).toBe(personFindings[1].entityId);

    const split = splitFindingToNewEntity(findings, entities, personFindings[1].id, 42, sample);
    const afterSplitPersons = split.findings.filter((f) => f.category === 'PERSON');
    expect(afterSplitPersons[0].entityId).not.toBe(afterSplitPersons[1].entityId);

    const remerged = mergeEntities(
      split.findings,
      split.entities,
      afterSplitPersons[1].entityId,
      afterSplitPersons[0].entityId
    );
    const afterMergePersons = remerged.findings.filter((f) => f.category === 'PERSON');
    expect(afterMergePersons[0].entityId).toBe(afterMergePersons[1].entityId);
  });

  it('assigns gender-consistent pseudonyms for salutations and merges duplicate Ms. occurrences', () => {
    const doc = 'Ms. Elena Rostova spoke with Herr Tobias König. Later Ms. Elena Rostova replied.';
    const rawItems: RawDetection[] = [
      { category: 'GENDER', text: 'Ms.', start: 0, end: 3, source: 'rule', detector: 'rule:gender', confidence: 0.95 },
      { category: 'PERSON', text: 'Elena Rostova', start: 4, end: 17, source: 'rule', detector: 'rule:name-salutation', confidence: 0.9 },
      { category: 'GENDER', text: 'Herr', start: 29, end: 33, source: 'rule', detector: 'rule:gender', confidence: 0.95 },
      { category: 'PERSON', text: 'Tobias König', start: 34, end: 46, source: 'rule', detector: 'rule:name-salutation', confidence: 0.9 },
      { category: 'GENDER', text: 'Ms.', start: 54, end: 57, source: 'rule', detector: 'rule:gender', confidence: 0.95 },
      { category: 'PERSON', text: 'Elena Rostova', start: 58, end: 71, source: 'rule', detector: 'rule:name-salutation', confidence: 0.9 },
    ];
    const { findings, entities } = buildEntitiesForFindings(
      mergeDetections(doc, 'd-gender', rawItems),
      doc,
      12345
    );

    const msEntities = entities.filter(
      (e) => e.category === 'GENDER' && e.canonicalText === 'Ms.'
    );
    expect(msEntities).toHaveLength(1);
    expect(findings.filter((f) => f.entityId === msEntities[0].id)).toHaveLength(2);

    const femaleFirsts = new Set([
      'Clara', 'Hannah', 'Nora', 'Miriam', 'Lea', 'Elena', 'Amelie', 'Sophie', 'Tessa', 'Klara',
      'Mina', 'Freja', 'Alina', 'Lina', 'Paula', 'Julia', 'Laura', 'Johanna', 'Maya', 'Eva',
    ]);
    const maleFirsts = new Set([
      'Jonas', 'Lukas', 'Felix', 'Tobias', 'Simon', 'David', 'Moritz', 'Henrik', 'Julian', 'Jakob',
      'Oskar', 'Emil', 'Bastian', 'Anton', 'Daniel', 'Martin', 'Stefan', 'Philipp', 'Niklas', 'Oliver',
    ]);

    const elenaEnt = entities.find((e) => e.canonicalText === 'Elena Rostova')!;
    const tobiasEnt = entities.find((e) => e.canonicalText === 'Tobias König')!;
    expect(femaleFirsts.has(elenaEnt.pseudonym.split(' ')[0])).toBe(true);
    expect(maleFirsts.has(tobiasEnt.pseudonym.split(' ')[0])).toBe(true);

    // Ensure a person pseudonym never reuses a first or last name already present in source text
    const lukasDoc = 'Yesterday Lukas Brenner met Jonas Lindemann.';
    const lukasRaw: RawDetection[] = [
      { category: 'PERSON', text: 'Lukas Brenner', start: 10, end: 23, source: 'ml', detector: 'ml', confidence: 0.95 },
    ];
    for (let testSeed = 1; testSeed <= 40; testSeed++) {
      const { entities: ents } = buildEntitiesForFindings(
        mergeDetections(lukasDoc, 'd-col', lukasRaw),
        lukasDoc,
        testSeed
      );
      const [first, last] = ents[0].pseudonym.split(' ');
      expect(first.toLowerCase()).not.toBe('lukas');
      expect(first.toLowerCase()).not.toBe('jonas');
      expect(last.toLowerCase()).not.toBe('brenner');
      expect(last.toLowerCase()).not.toBe('lindemann');
    }
  });
});
