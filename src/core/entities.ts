import { CATEGORY_META_MAP } from './categories';
import { generatePseudonym, inferPersonGenderHint } from './pseudonyms';
import type { Entity, Finding, PiiCategory, PseudonymMappingKey } from './types';

export function normalizeLookupKey(text: string): string {
  return text
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^[.,;:!?'"()[\]]+|[.,;:!?'"()[\]]+$/g, '')
    .toLowerCase();
}

function makeEntityId(index: number): string {
  return `ent_${index}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Cluster findings into consistent entities and assign pseudonyms.
 * Reuses any matching entries from an active PseudonymMappingKey (for cross-document consistency).
 */
export function buildEntitiesForFindings(
  findings: Finding[],
  sourceText: string,
  seed: number,
  activeMappingKey?: PseudonymMappingKey | null
): { findings: Finding[]; entities: Entity[] } {
  const sourceLower = sourceText.toLowerCase();
  const usedPseudonyms = new Set<string>();

  // Pre-seed lookup map from activeMappingKey
  const keyLookup = new Map<string, string>();
  if (activeMappingKey) {
    for (const entry of activeMappingKey.entries) {
      keyLookup.set(`${entry.category}:${entry.normalizedKey}`, entry.pseudonym);
      usedPseudonyms.add(entry.pseudonym.toLowerCase());
    }
  }

  const entities: Entity[] = [];
  const entityByExactKey = new Map<string, Entity>();
  const labelCounterByCat: Partial<Record<PiiCategory, number>> = {};

  // First pass: process multi-word PERSON findings first so single-word mentions can link cleanly
  const sortedIndices = findings
    .map((f, idx) => ({ f, idx }))
    .sort((a, b) => {
      if (a.f.category === 'PERSON' && b.f.category === 'PERSON') {
        const wa = a.f.text.trim().split(/\s+/).length;
        const wb = b.f.text.trim().split(/\s+/).length;
        if (wa !== wb) return wb - wa; // multi-word first
      }
      return a.f.location.start - b.f.location.start;
    });

  // Track single-word -> candidate multi-word PERSON entities to ensure unambiguous linking
  const tokenToPersonEntities = new Map<string, Set<Entity>>();

  const registerPersonTokens = (entity: Entity) => {
    const words = normalizeLookupKey(entity.canonicalText).split(' ');
    if (words.length < 2) return;
    for (const w of words) {
      if (w.length < 2) continue;
      if (!tokenToPersonEntities.has(w)) {
        tokenToPersonEntities.set(w, new Set());
      }
      tokenToPersonEntities.get(w)!.add(entity);
    }
  };

  const assignedEntityId = new Array<string>(findings.length);

  // Pass 1A: Exact matches & multi-word PERSON creation
  const deferredSingleWordPersons: Array<{ f: Finding; idx: number }> = [];

  for (const { f, idx } of sortedIndices) {
    const norm = normalizeLookupKey(f.text);
    const exactKey = `${f.category}:${norm}`;

    if (f.category === 'PERSON' && norm.split(' ').length === 1) {
      deferredSingleWordPersons.push({ f, idx });
      continue;
    }

    let entity = entityByExactKey.get(exactKey);
    if (!entity) {
      const nextIndex = (labelCounterByCat[f.category] ?? 0) + 1;
      labelCounterByCat[f.category] = nextIndex;

      const fromKey = keyLookup.get(exactKey);
      const supportsPseudo = CATEGORY_META_MAP[f.category].supportsRealisticPseudonym;
      const genderHint =
        f.category === 'PERSON'
          ? inferPersonGenderHint(
              f.text,
              sourceText,
              findings
                .filter(
                  (cand) =>
                    cand.category === 'PERSON' && normalizeLookupKey(cand.text) === norm
                )
                .map((cand) => cand.location.start)
            )
          : 'neutral';
      const pseudonym =
        fromKey ??
        (supportsPseudo && f.category !== 'DATE'
          ? generatePseudonym(f.category, f.text, seed, usedPseudonyms, sourceLower, genderHint)
          : '');

      entity = {
        id: makeEntityId(entities.length + 1),
        category: f.category,
        canonicalText: f.text.trim(),
        aliases: [norm],
        pseudonym,
        labelIndex: nextIndex,
      };
      entities.push(entity);
      entityByExactKey.set(exactKey, entity);
      if (f.category === 'PERSON') {
        registerPersonTokens(entity);
      }
    }

    assignedEntityId[idx] = entity.id;
  }

  // Pass 1B: Single-word PERSON mentions — link to multi-word entity ONLY if unambiguous
  for (const { f, idx } of deferredSingleWordPersons) {
    const norm = normalizeLookupKey(f.text);
    const exactKey = `PERSON:${norm}`;

    let entity = entityByExactKey.get(exactKey);
    if (!entity) {
      const candidates = tokenToPersonEntities.get(norm);
      if (candidates && candidates.size === 1) {
        entity = Array.from(candidates)[0];
        if (!entity.aliases.includes(norm)) {
          entity.aliases.push(norm);
        }
        entityByExactKey.set(exactKey, entity);
      } else {
        const nextIndex = (labelCounterByCat['PERSON'] ?? 0) + 1;
        labelCounterByCat['PERSON'] = nextIndex;
        const fromKey = keyLookup.get(exactKey);
        const genderHint = inferPersonGenderHint(f.text, sourceText, [f.location.start]);
        const pseudonym =
          fromKey ??
          generatePseudonym('PERSON', f.text, seed, usedPseudonyms, sourceLower, genderHint);

        entity = {
          id: makeEntityId(entities.length + 1),
          category: 'PERSON',
          canonicalText: f.text.trim(),
          aliases: [norm],
          pseudonym,
          labelIndex: nextIndex,
        };
        entities.push(entity);
        entityByExactKey.set(exactKey, entity);
      }
    }

    assignedEntityId[idx] = entity.id;
  }

  // Re-sort entities by first appearance in document for clean sidebar ordering
  const firstAppearance = new Map<string, number>();
  findings.forEach((f, idx) => {
    const eid = assignedEntityId[idx];
    const prev = firstAppearance.get(eid);
    if (prev === undefined || f.location.start < prev) {
      firstAppearance.set(eid, f.location.start);
    }
  });
  entities.sort((a, b) => (firstAppearance.get(a.id) ?? 0) - (firstAppearance.get(b.id) ?? 0));

  // Re-number labelIndex cleanly in document order
  const finalCounts: Partial<Record<PiiCategory, number>> = {};
  for (const ent of entities) {
    const c = (finalCounts[ent.category] ?? 0) + 1;
    finalCounts[ent.category] = c;
    ent.labelIndex = c;
  }

  const updatedFindings = findings.map((f, idx) => ({
    ...f,
    entityId: assignedEntityId[idx],
  }));

  return { findings: updatedFindings, entities };
}

/**
 * Merge sourceEntityId into targetEntityId (all findings move to targetEntityId).
 */
export function mergeEntities(
  findings: Finding[],
  entities: Entity[],
  sourceEntityId: string,
  targetEntityId: string
): { findings: Finding[]; entities: Entity[] } {
  if (sourceEntityId === targetEntityId) return { findings, entities };
  const source = entities.find((e) => e.id === sourceEntityId);
  const target = entities.find((e) => e.id === targetEntityId);
  if (!source || !target) return { findings, entities };

  const mergedAliases = Array.from(new Set([...target.aliases, ...source.aliases]));
  const updatedTarget: Entity = {
    ...target,
    aliases: mergedAliases,
    canonicalText:
      source.canonicalText.length > target.canonicalText.length
        ? source.canonicalText
        : target.canonicalText,
  };

  const nextEntities = entities
    .filter((e) => e.id !== sourceEntityId)
    .map((e) => (e.id === targetEntityId ? updatedTarget : e));

  const nextFindings = findings.map((f) =>
    f.entityId === sourceEntityId ? { ...f, entityId: targetEntityId } : f
  );

  return { findings: nextFindings, entities: nextEntities };
}

/**
 * Split a single finding out of its current entity into a new independent entity.
 */
export function splitFindingToNewEntity(
  findings: Finding[],
  entities: Entity[],
  findingId: string,
  seed: number,
  sourceText: string
): { findings: Finding[]; entities: Entity[] } {
  const targetFinding = findings.find((f) => f.id === findingId);
  if (!targetFinding) return { findings, entities };

  const siblingCount = findings.filter((f) => f.entityId === targetFinding.entityId).length;
  if (siblingCount <= 1) return { findings, entities };

  const used = new Set(entities.map((e) => e.pseudonym.toLowerCase()).filter(Boolean));
  const sameCategoryCount = entities.filter((e) => e.category === targetFinding.category).length;
  const supportsPseudo = CATEGORY_META_MAP[targetFinding.category].supportsRealisticPseudonym;
  const newPseudo =
    supportsPseudo && targetFinding.category !== 'DATE'
      ? generatePseudonym(
          targetFinding.category,
          `${targetFinding.text}#${sameCategoryCount + 1}`,
          seed + sameCategoryCount * 97,
          used,
          sourceText.toLowerCase()
        )
      : '';

  const newEntity: Entity = {
    id: makeEntityId(entities.length + 1),
    category: targetFinding.category,
    canonicalText: targetFinding.text.trim(),
    aliases: [normalizeLookupKey(targetFinding.text)],
    pseudonym: newPseudo,
    labelIndex: sameCategoryCount + 1,
  };

  const nextFindings = findings.map((f) =>
    f.id === findingId ? { ...f, entityId: newEntity.id } : f
  );

  return {
    findings: nextFindings,
    entities: [...entities, newEntity],
  };
}
