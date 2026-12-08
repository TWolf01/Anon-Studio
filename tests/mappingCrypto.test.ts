import { describe, expect, it } from 'vitest';
import { renderAnonymization } from '../src/core/anonymizer';
import { createDefaultCategorySettings } from '../src/core/categories';
import { buildEntitiesForFindings } from '../src/core/entities';
import { buildMappingKey, decryptMappingKey, encryptMappingKey } from '../src/core/mappingCrypto';
import { mergeDetections } from '../src/core/mergeFindings';
import type { RawDetection } from '../src/core/types';

describe('mappingCrypto & cross-document key reuse', () => {
  it('encrypts, decrypts, rejects wrong passphrases, and produces identical pseudonyms across documents', async () => {
    const doc1 = 'Mara Stein met on 14.03.2024.';
    const raw1: RawDetection[] = [
      { category: 'PERSON', text: 'Mara Stein', start: 0, end: 10, source: 'ml', detector: 'ml', confidence: 0.95 },
      { category: 'DATE', text: '14.03.2024', start: 18, end: 28, source: 'rule', detector: 'rule:date', confidence: 0.98 },
    ];
    const c1 = buildEntitiesForFindings(mergeDetections(doc1, 'd1', raw1), doc1, 999);
    const key = buildMappingKey(c1.entities, 45, 999);

    const encrypted = await encryptMappingKey(key, 'strong-passphrase');
    expect(encrypted.format).toBe('anon-studio-mapping');
    expect(encrypted.ciphertext).not.toContain('Mara Stein');

    // Wrong password must fail
    await expect(decryptMappingKey(encrypted, 'wrong-password')).rejects.toThrow();

    // Right password restores exact key
    const restored = await decryptMappingKey(encrypted, 'strong-passphrase');
    expect(restored.dateShiftDays).toBe(45);

    // Apply restored key to a completely separate Document 2
    const doc2 = 'Later, Mara Stein sent an update on 14.03.2024.';
    const raw2: RawDetection[] = [
      { category: 'PERSON', text: 'Mara Stein', start: 7, end: 17, source: 'ml', detector: 'ml', confidence: 0.95 },
      { category: 'DATE', text: '14.03.2024', start: 36, end: 46, source: 'rule', detector: 'rule:date', confidence: 0.98 },
    ];
    const c2 = buildEntitiesForFindings(mergeDetections(doc2, 'd2', raw2), doc2, restored.seed, restored);

    const out1 = renderAnonymization(doc1, c1.findings, c1.entities, {
      globalMode: 'pseudonymize',
      dateShiftDays: 45,
      numberedLabels: false,
      categorySettings: createDefaultCategorySettings(),
    });
    const out2 = renderAnonymization(doc2, c2.findings, c2.entities, {
      globalMode: 'pseudonymize',
      dateShiftDays: restored.dateShiftDays,
      numberedLabels: false,
      categorySettings: createDefaultCategorySettings(),
    });

    const alias1 = c1.entities.find((e) => e.category === 'PERSON')!.pseudonym;
    const alias2 = c2.entities.find((e) => e.category === 'PERSON')!.pseudonym;
    expect(alias2).toBe(alias1);
    expect(out1.outputText).toContain(alias1);
    expect(out2.outputText).toContain(alias1);
    expect(out1.outputText).toContain('28.04.2024');
    expect(out2.outputText).toContain('28.04.2024');
  });
});
